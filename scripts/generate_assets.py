"""
Teutoburg Chess — Headless Blender 5.3 Asset Pipeline
Generuje izometrickou desku (board.png), 24 figurek (2 frakce x 2 barvy x 6 typů),
kontrolní arch (preview_sheet.png) a přesný manifest souřadnic (manifest.json).

Spuštění:
  blender --background --python scripts/generate_assets.py
"""

from __future__ import annotations

import json
import math
import os
import shutil
import sys
from pathlib import Path
from typing import Iterable

import bmesh
import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Euler, Matrix, Vector

# ==============================================================================
# Cesty a základní konstanty
# ==============================================================================

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "public" / "assets"
PIECES_DIR = ASSETS_DIR / "pieces"

BOARD_PATH = ASSETS_DIR / "board.png"
PREVIEW_PATH = ASSETS_DIR / "preview_sheet.png"
MANIFEST_PATH = ASSETS_DIR / "manifest.json"

BOARD_RES = (1600, 1200)
TOP_BOARD_RES = (1200, 1200)
PIECE_RES = (256, 384)

BOARD_ORTHO_SCALE = 14.0
TOP_BOARD_ORTHO_SCALE = 10.6
PIECE_ORTHO_SCALE = 1.85
CAM_EULER = Euler((math.radians(58.0), 0.0, math.radians(45.0)), "XYZ")
TOP_CAM_EULER = Euler((0.0, 0.0, 0.0), "XYZ")
CAM_DISTANCE = 25.0

BOARD_TARGET = Vector((0.0, 0.0, -0.10))
TOP_BOARD_TARGET = Vector((0.0, 0.0, 0.0))
PIECE_TARGET = Vector((0.0, 0.0, 0.88))

BOARD_SAMPLES = 32
PIECE_SAMPLES = 32

PIECE_FACING_Z = math.radians(35.0)

FACTIONS = ("roman", "german", "classic")
COLORS = ("white", "black")
PIECE_TYPES = ("p", "r", "n", "b", "q", "k")


# ==============================================================================
# Správa scény a Blender 5.3 nastavení renderu
# ==============================================================================


def clear_scene() -> None:
    """Vyčistí všechny objekty a nepoužitá data ze scény."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat)
    for cam in list(bpy.data.cameras):
        bpy.data.cameras.remove(cam)
    for light in list(bpy.data.lights):
        bpy.data.lights.remove(light)


def get_or_create_collection(name: str) -> bpy.types.Collection:
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def remove_collection_objects(col: bpy.types.Collection) -> None:
    """Odstraní všechny objekty z dané kolekce včetně jejich mesh dat."""
    for obj in list(col.objects):
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if isinstance(data, bpy.types.Mesh) and data.users == 0:
            bpy.data.meshes.remove(data)


def setup_render_engine(scene: bpy.types.Scene) -> None:
    """Nastaví Cycles CPU s OpenImageDenoise a AgX color managementem."""
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transparent_max_bounces = 6
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02

    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.resolution_percentage = 100

    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        pass
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        try:
            scene.view_settings.look = "None"
        except Exception:
            pass
    scene.view_settings.exposure = 0.0


def setup_world(scene: bpy.types.Scene) -> None:
    """Nastaví jemné studiové okolní světlo (bez přepalů)."""
    world = scene.world
    if world is None:
        world = bpy.data.worlds.new("TeutoburgWorld")
        scene.world = world
    if world.node_tree is None:
        world.use_nodes = True

    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.35, 0.38, 0.45, 1.0)
    bg.inputs["Strength"].default_value = 0.28
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def create_sun_light(
    name: str,
    euler_deg: tuple[float, float, float],
    energy: float,
    color: tuple[float, float, float],
    angle_rad: float,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    light_data = bpy.data.lights.new(name=name, type="SUN")
    light_data.energy = energy
    light_data.color = color
    light_data.angle = angle_rad
    obj = bpy.data.objects.new(name=name, object_data=light_data)
    obj.rotation_euler = Euler(tuple(math.radians(a) for a in euler_deg), "XYZ")
    collection.objects.link(obj)
    return obj


def setup_lighting(collection: bpy.types.Collection) -> None:
    """Konzistentní 3-bodové směrové osvětlení pro desku i všechny figurky."""
    create_sun_light(
        "KeySun",
        euler_deg=(46.0, 16.0, 22.0),
        energy=3.2,
        color=(1.0, 0.90, 0.74),
        angle_rad=0.18,
        collection=collection,
    )
    create_sun_light(
        "FillSun",
        euler_deg=(54.0, -24.0, 96.0),
        energy=0.80,
        color=(0.70, 0.82, 1.0),
        angle_rad=0.80,
        collection=collection,
    )
    create_sun_light(
        "RimSun",
        euler_deg=(-48.0, 12.0, 52.0),
        energy=1.35,
        color=(1.0, 0.94, 0.84),
        angle_rad=0.25,
        collection=collection,
    )


def create_ortho_camera(collection: bpy.types.Collection) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new("IsoCamera")
    cam_data.type = "ORTHO"
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.clip_start = 0.1
    cam_data.clip_end = 100.0
    cam_obj = bpy.data.objects.new("IsoCamera", cam_data)
    collection.objects.link(cam_obj)
    bpy.context.scene.camera = cam_obj
    return cam_obj


def configure_camera(
    cam_obj: bpy.types.Object,
    target: Vector,
    ortho_scale: float,
    resolution: tuple[int, int],
    euler: Euler = CAM_EULER,
) -> None:
    """Zarovná ortografickou kameru přesně na cílový bod v prostoru."""
    scene = bpy.context.scene
    scene.render.resolution_x = resolution[0]
    scene.render.resolution_y = resolution[1]
    cam_obj.data.ortho_scale = ortho_scale
    cam_obj.rotation_euler = euler
    rot_mat = euler.to_matrix()
    cam_obj.location = target + (rot_mat @ Vector((0.0, 0.0, CAM_DISTANCE)))
    bpy.context.view_layer.update()


def project_point(scene: bpy.types.Scene, cam_obj: bpy.types.Object, world_pt: Vector) -> tuple[float, float, float]:
    """Vypočítá normalizovanou souřadnici pro Canvas (počátek vlevo nahoře) a hloubku."""
    co = world_to_camera_view(scene, cam_obj, world_pt)
    return float(co.x), float(1.0 - co.y), float(co.z)


# ==============================================================================
# Procedurální materiály (kompatibilní s Blender 5.3, kalibrované pro lineární sRGB)
# ==============================================================================


def _new_material(name: str) -> tuple[bpy.types.Material, bpy.types.NodeTree, bpy.types.Node]:
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    return mat, nt, bsdf


def build_veined_stone_material(
    name: str,
    color_a: tuple[float, float, float, float],
    color_b: tuple[float, float, float, float],
    noise_scale: float,
    roughness: float,
    coat_weight: float,
    bump_strength: float,
    distortion: float = 2.2,
    specular_ior_level: float = 0.52,
) -> bpy.types.Material:
    """Přirozený mramor / břidlice / obsidián přes jemný organický šum bez pruhování."""
    mat, nt, bsdf = _new_material(name)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = noise_scale
    noise.inputs["Detail"].default_value = 7.0
    noise.inputs["Roughness"].default_value = 0.62
    noise.inputs["Distortion"].default_value = distortion
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.30
    ramp.color_ramp.elements[0].color = color_a
    ramp.color_ramp.elements[1].position = 0.72
    ramp.color_ramp.elements[1].color = color_b
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = specular_ior_level
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    bsdf.inputs["Coat Roughness"].default_value = 0.16

    if bump_strength > 0.0:
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.012
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def build_metal_material(
    name: str,
    color_a: tuple[float, float, float, float],
    color_b: tuple[float, float, float, float],
    metallic: float,
    roughness: float,
    bump_strength: float = 0.025,
    specular_ior_level: float = 0.6,
) -> bpy.types.Material:
    mat, nt, bsdf = _new_material(name)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 10.0
    noise.inputs["Detail"].default_value = 5.0
    noise.inputs["Roughness"].default_value = 0.60
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = color_a
    ramp.color_ramp.elements[1].position = 0.75
    ramp.color_ramp.elements[1].color = color_b
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = specular_ior_level

    if bump_strength > 0.0:
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.008
        nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def build_wood_material(
    name: str,
    color_a: tuple[float, float, float, float],
    color_b: tuple[float, float, float, float],
    roughness: float = 0.44,
) -> bpy.types.Material:
    mat, nt, bsdf = _new_material(name)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.2, 7.5, 1.2)
    nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 4.5
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.62
    noise.inputs["Distortion"].default_value = 0.8
    nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.28
    ramp.color_ramp.elements[0].color = color_a
    ramp.color_ramp.elements[1].position = 0.75
    ramp.color_ramp.elements[1].color = color_b
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = 0.40

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.055
    bump.inputs["Distance"].default_value = 0.01
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def build_board_materials() -> dict[str, bpy.types.Material]:
    return {
        "tile_light": build_veined_stone_material(
            "TileLight_Travertine",
            color_a=(0.50, 0.43, 0.31, 1.0),
            color_b=(0.64, 0.56, 0.42, 1.0),
            noise_scale=3.8,
            roughness=0.52,
            coat_weight=0.05,
            bump_strength=0.05,
            distortion=1.8,
        ),
        "tile_dark": build_veined_stone_material(
            "TileDark_Basalt",
            color_a=(0.022, 0.025, 0.030, 1.0),
            color_b=(0.048, 0.053, 0.062, 1.0),
            noise_scale=3.4,
            roughness=0.42,
            coat_weight=0.10,
            bump_strength=0.05,
            distortion=2.2,
        ),
        "frame_wood": build_wood_material(
            "Frame_DarkOak",
            color_a=(0.026, 0.014, 0.008, 1.0),
            color_b=(0.062, 0.035, 0.018, 1.0),
            roughness=0.44,
        ),
        "frame_stone": build_veined_stone_material(
            "Frame_Granite",
            color_a=(0.06, 0.055, 0.05, 1.0),
            color_b=(0.10, 0.092, 0.085, 1.0),
            noise_scale=6.0,
            roughness=0.58,
            coat_weight=0.0,
            bump_strength=0.04,
        ),
        "frame_bronze": build_metal_material(
            "Frame_Bronze",
            color_a=(0.44, 0.30, 0.12, 1.0),
            color_b=(0.70, 0.50, 0.22, 1.0),
            metallic=0.90,
            roughness=0.28,
            bump_strength=0.025,
        ),
    }


def build_piece_palettes() -> dict[str, dict[str, bpy.types.Material]]:
    """Materiály pro bílou (slonovina/mramor + zlato) a černou (tmavý obsidián + patinovaný bronz)."""
    white_palette = {
        "body": build_veined_stone_material(
            "White_Carrara",
            color_a=(0.66, 0.59, 0.48, 1.0),
            color_b=(0.86, 0.81, 0.71, 1.0),
            noise_scale=4.2,
            roughness=0.24,
            coat_weight=0.22,
            bump_strength=0.025,
            distortion=2.6,
        ),
        "accent": build_metal_material(
            "White_Gold",
            color_a=(0.74, 0.54, 0.16, 1.0),
            color_b=(0.92, 0.72, 0.26, 1.0),
            metallic=0.94,
            roughness=0.22,
            bump_strength=0.02,
        ),
        "trim": build_veined_stone_material(
            "White_Limestone",
            color_a=(0.54, 0.47, 0.37, 1.0),
            color_b=(0.68, 0.61, 0.50, 1.0),
            noise_scale=5.5,
            roughness=0.38,
            coat_weight=0.05,
            bump_strength=0.03,
            distortion=1.6,
        ),
    }

    black_palette = {
        "body": build_veined_stone_material(
            "Black_Obsidian",
            color_a=(0.015, 0.017, 0.021, 1.0),
            color_b=(0.042, 0.046, 0.055, 1.0),
            noise_scale=4.4,
            roughness=0.24,
            coat_weight=0.34,
            bump_strength=0.03,
            distortion=2.4,
        ),
        "accent": build_metal_material(
            "Black_Bronze",
            color_a=(0.38, 0.25, 0.12, 1.0),
            color_b=(0.64, 0.43, 0.20, 1.0),
            metallic=0.90,
            roughness=0.28,
            bump_strength=0.03,
        ),
        "trim": build_metal_material(
            "Black_DarkIron",
            color_a=(0.055, 0.058, 0.068, 1.0),
            color_b=(0.095, 0.102, 0.118, 1.0),
            metallic=0.65,
            roughness=0.36,
            bump_strength=0.035,
        ),
    }

    black_rook_palette = {
        "body": build_veined_stone_material(
            "BlackRook_MatteBasalt",
            color_a=(0.014, 0.016, 0.020, 1.0),
            color_b=(0.036, 0.040, 0.048, 1.0),
            noise_scale=4.6,
            roughness=0.56,
            coat_weight=0.0,
            bump_strength=0.045,
            distortion=2.4,
            specular_ior_level=0.22,
        ),
        "accent": black_palette["accent"],
        "trim": build_metal_material(
            "BlackRook_MatteCharcoalIron",
            color_a=(0.028, 0.031, 0.038, 1.0),
            color_b=(0.055, 0.060, 0.070, 1.0),
            metallic=0.22,
            roughness=0.62,
            bump_strength=0.04,
            specular_ior_level=0.22,
        ),
    }

    return {"white": white_palette, "black": black_palette, "black_rook": black_rook_palette}


# ==============================================================================
# Geometrické utility (bmesh + modifikátory bez zastaralého use_auto_smooth)
# ==============================================================================


def _finalize_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = False,
    bevel_width: float = 0.0,
    bevel_segments: int = 2,
    edge_split_deg: float | None = None,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = Euler(rotation, "XYZ")
    obj.data.materials.append(material)
    collection.objects.link(obj)

    if bevel_width > 0.0:
        mod = obj.modifiers.new(name="Bevel", type="BEVEL")
        mod.width = bevel_width
        mod.segments = bevel_segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(30.0)

    if edge_split_deg is not None:
        es = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
        es.use_edge_angle = True
        es.split_angle = math.radians(edge_split_deg)

    return obj


def make_box(
    name: str,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel_width: float = 0.006,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return _finalize_mesh_object(
        name,
        bm,
        material,
        collection,
        location=center,
        rotation=rotation,
        smooth=False,
        bevel_width=bevel_width,
        bevel_segments=2,
    )


def make_frustum(
    name: str,
    radius1: float,
    radius2: float,
    depth: float,
    segments: int,
    center: tuple[float, float, float],
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
    bevel_width: float = 0.0,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
    )
    return _finalize_mesh_object(
        name,
        bm,
        material,
        collection,
        location=center,
        rotation=rotation,
        smooth=smooth,
        bevel_width=bevel_width,
        edge_split_deg=38.0 if smooth else None,
    )


def make_sphere(
    name: str,
    radius: float,
    scale: tuple[float, float, float],
    center: tuple[float, float, float],
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    segments: int = 28,
    rings: int = 16,
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    return _finalize_mesh_object(
        name,
        bm,
        material,
        collection,
        location=center,
        rotation=rotation,
        smooth=True,
    )


def make_lathe(
    name: str,
    profile_rz: Iterable[tuple[float, float]],
    segments: int,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
    edge_split_deg: float | None = 36.0,
    bevel_width: float = 0.0,
) -> bpy.types.Object:
    """Vytvoří rotační těleso z profilu (r, z) kolem osy Z."""
    pts = list(profile_rz)
    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []

    for r, z in pts:
        r_safe = max(r, 0.0005)
        ring: list[bmesh.types.BMVert] = []
        for s in range(segments):
            ang = 2.0 * math.pi * s / segments
            ring.append(bm.verts.new((r_safe * math.cos(ang), r_safe * math.sin(ang), z)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])

    return _finalize_mesh_object(
        name,
        bm,
        material,
        collection,
        location=location,
        rotation=rotation,
        smooth=smooth,
        bevel_width=bevel_width,
        edge_split_deg=edge_split_deg if smooth else None,
    )


def make_extruded_polygon(
    name: str,
    poly_xy: list[tuple[float, float]],
    depth: float,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = False,
    bevel_width: float = 0.005,
    edge_split_deg: float | None = None,
) -> bpy.types.Object:
    """Vytlačí uzavřený 2D polygon ze z=-depth/2 do z=+depth/2."""
    bm = bmesh.new()
    half = depth * 0.5
    bot = [bm.verts.new((x, y, -half)) for x, y in poly_xy]
    top = [bm.verts.new((x, y, half)) for x, y in poly_xy]
    n = len(poly_xy)
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))

    return _finalize_mesh_object(
        name,
        bm,
        material,
        collection,
        location=location,
        rotation=rotation,
        smooth=smooth,
        bevel_width=bevel_width,
        edge_split_deg=edge_split_deg,
    )


def make_torus_ring(
    name: str,
    major_r: float,
    minor_r: float,
    major_seg: int,
    minor_seg: int,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(major_seg):
        theta = 2.0 * math.pi * i / major_seg
        ring: list[bmesh.types.BMVert] = []
        for j in range(minor_seg):
            phi = 2.0 * math.pi * j / minor_seg
            rx = (major_r + minor_r * math.cos(phi)) * math.cos(theta)
            ry = (major_r + minor_r * math.cos(phi)) * math.sin(theta)
            rz = minor_r * math.sin(phi)
            ring.append(bm.verts.new((rx, ry, rz)))
        rings.append(ring)

    for i in range(major_seg):
        inext = (i + 1) % major_seg
        for j in range(minor_seg):
            jnext = (j + 1) % minor_seg
            bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))

    return _finalize_mesh_object(
        name,
        bm,
        material,
        collection,
        location=location,
        rotation=rotation,
        smooth=True,
    )


def make_parented_weapon(
    name: str,
    collection: bpy.types.Collection,
    pivot_loc: tuple[float, float, float],
    pivot_rot_deg: tuple[float, float, float],
) -> bpy.types.Object:
    """Vytvoří prázdný pivot pro zbraň, aby všechny díly zbraně zůstaly pevně spojené."""
    pivot = bpy.data.objects.new(name, None)
    pivot.location = pivot_loc
    pivot.rotation_euler = Euler(tuple(math.radians(a) for a in pivot_rot_deg), "XYZ")
    collection.objects.link(pivot)
    return pivot


def attach_to_pivot(obj: bpy.types.Object, pivot: bpy.types.Object) -> None:
    obj.parent = pivot


def create_shadow_catcher(size: float, z_pos: float, collection: bpy.types.Collection) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=size * 0.5)
    mesh = bpy.data.meshes.new("ShadowCatcher")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("ShadowCatcher", mesh)
    obj.location = (0.0, 0.0, z_pos)
    obj.is_shadow_catcher = True
    collection.objects.link(obj)
    return obj


# ==============================================================================
# Stavba desky (board.png) a výpočet souřadnic 64 políček
# ==============================================================================


def build_board(collection: bpy.types.Collection, mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    for rank in range(8):
        for file_idx in range(8):
            cx = file_idx - 3.5
            cy = rank - 3.5
            is_light = (file_idx + rank) % 2 == 1
            mat = mats["tile_light"] if is_light else mats["tile_dark"]
            make_box(
                f"Tile_{chr(97 + file_idx)}{rank + 1}",
                size=(0.982, 0.982, 0.18),
                center=(cx, cy, -0.09),
                material=mat,
                collection=collection,
                bevel_width=0.022,
            )

    make_box(
        "BoardMortarBase",
        size=(8.12, 8.12, 0.24),
        center=(0.0, 0.0, -0.14),
        material=mats["frame_stone"],
        collection=collection,
        bevel_width=0.02,
    )

    inlay_len = 8.24
    inlay_w = 0.08
    for sx, sy, w, h, tag in [
        (0.0, -4.08, inlay_len, inlay_w, "S"),
        (0.0, 4.08, inlay_len, inlay_w, "N"),
        (-4.08, 0.0, inlay_w, inlay_len, "W"),
        (4.08, 0.0, inlay_w, inlay_len, "E"),
    ]:
        make_box(
            f"BronzeInlay_{tag}",
            size=(w, h, 0.06),
            center=(sx, sy, -0.015),
            material=mats["frame_bronze"],
            collection=collection,
            bevel_width=0.01,
        )

    bm = bmesh.new()
    outer_top = 4.62
    outer_bot = 4.78
    inner = 4.08
    z_top = 0.045
    z_bot = -0.50

    v_it = [bm.verts.new((x, y, z_top)) for x, y in [(-inner, -inner), (inner, -inner), (inner, inner), (-inner, inner)]]
    v_ot = [bm.verts.new((x, y, z_top - 0.07)) for x, y in [(-outer_top, -outer_top), (outer_top, -outer_top), (outer_top, outer_top), (-outer_top, outer_top)]]
    v_ob = [bm.verts.new((x, y, z_bot)) for x, y in [(-outer_bot, -outer_bot), (outer_bot, -outer_bot), (outer_bot, outer_bot), (-outer_bot, outer_bot)]]
    v_ib = [bm.verts.new((x, y, z_bot)) for x, y in [(-inner, -inner), (inner, -inner), (inner, inner), (-inner, inner)]]

    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((v_it[i], v_ot[i], v_ot[j], v_it[j]))
        bm.faces.new((v_ot[i], v_ob[i], v_ob[j], v_ot[j]))
        bm.faces.new((v_ob[i], v_ib[i], v_ib[j], v_ob[j]))
        bm.faces.new((v_ib[i], v_it[i], v_it[j], v_ib[j]))

    _finalize_mesh_object(
        "OuterOakFrame",
        bm,
        mats["frame_wood"],
        collection,
        smooth=False,
        bevel_width=0.025,
        bevel_segments=2,
    )

    make_box(
        "BoardUnderBody",
        size=(8.20, 8.20, 0.24),
        center=(0.0, 0.0, -0.38),
        material=mats["frame_wood"],
        collection=collection,
        bevel_width=0.015,
    )

    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            cx = sx * 4.35
            cy = sy * 4.35
            make_box(
                f"CornerPlate_{int(sx)}_{int(sy)}",
                size=(0.38, 0.38, 0.05),
                center=(cx, cy, 0.025),
                material=mats["frame_bronze"],
                collection=collection,
                bevel_width=0.012,
            )
            make_frustum(
                f"CornerStud_{int(sx)}_{int(sy)}",
                radius1=0.075,
                radius2=0.04,
                depth=0.04,
                segments=12,
                center=(cx, cy, 0.065),
                material=mats["frame_bronze"],
                collection=collection,
                smooth=True,
            )

    board_pivot = bpy.data.objects.new("BoardPivot", None)
    board_pivot.location = (0.0, 0.0, 0.0)
    collection.objects.link(board_pivot)
    for obj in list(collection.objects):
        if obj is not board_pivot and obj.parent is None:
            obj.parent = board_pivot

    create_shadow_catcher(size=18.0, z_pos=-0.51, collection=collection)
    return board_pivot


def compute_board_squares(
    scene: bpy.types.Scene,
    cam_obj: bpy.types.Object,
    board_rot_z_rad: float = 0.0,
) -> dict[str, dict]:
    rot_mat = Matrix.Rotation(board_rot_z_rad, 4, "Z")
    squares: dict[str, dict] = {}
    for rank in range(8):
        for file_idx in range(8):
            sq_name = f"{chr(97 + file_idx)}{rank + 1}"
            cx = file_idx - 3.5
            cy = rank - 3.5
            center_world = rot_mat @ Vector((cx, cy, 0.0))
            nx, ny, depth = project_point(scene, cam_obj, center_world)
            corner_offsets = [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)]
            corners = []
            for ox, oy in corner_offsets:
                corner_world = rot_mat @ Vector((cx + ox, cy + oy, 0.0))
                px, py, _ = project_point(scene, cam_obj, corner_world)
                corners.append({"x": round(px, 6), "y": round(py, 6)})
            squares[sq_name] = {
                "center": {"x": round(nx, 6), "y": round(ny, 6)},
                "corners": corners,
                "depth": round(depth, 6),
            }
    return squares


# ==============================================================================
# Podstavce a všech 12 architektonických siluet figurek
# ==============================================================================


def build_plinth(
    faction: str,
    tier_height: float,
    col: bpy.types.Collection,
    pal: dict[str, bpy.types.Material],
) -> float:
    """Postaví jednotný zkosený podstavec a vrátí výšku horní plochy podstavce."""
    if faction == "roman":
        segs = 48
        profile = [
            (0.36, 0.0),
            (0.36, 0.045),
            (0.33, 0.075),
            (0.30, 0.085),
            (0.30, 0.11 + tier_height),
            (0.26, 0.135 + tier_height),
            (0.275, 0.155 + tier_height),
        ]
        make_lathe("Plinth", profile, segs, pal["body"], col, smooth=True, edge_split_deg=34.0)
        make_torus_ring(
            "PlinthRing",
            major_r=0.295,
            minor_r=0.015,
            major_seg=48,
            minor_seg=12,
            material=pal["accent"],
            collection=col,
            location=(0.0, 0.0, 0.092 + tier_height * 0.5),
        )
        return 0.155 + tier_height
    elif faction == "classic":
        segs = 48
        profile = [
            (0.36, 0.0),
            (0.36, 0.042),
            (0.34, 0.068),
            (0.305, 0.082),
            (0.312, 0.105 + tier_height * 0.45),
            (0.285, 0.128 + tier_height * 0.85),
            (0.255, 0.145 + tier_height),
            (0.268, 0.162 + tier_height),
        ]
        make_lathe("Plinth", profile, segs, pal["body"], col, smooth=True, edge_split_deg=34.0)
        make_torus_ring(
            "PlinthRing",
            major_r=0.302,
            minor_r=0.014,
            major_seg=48,
            minor_seg=12,
            material=pal["accent"],
            collection=col,
            location=(0.0, 0.0, 0.088 + tier_height * 0.35),
        )
        return 0.162 + tier_height
    else:
        segs = 8
        profile = [
            (0.37, 0.0),
            (0.37, 0.05),
            (0.33, 0.085),
            (0.31, 0.115 + tier_height),
            (0.27, 0.145 + tier_height),
        ]
        make_lathe("Plinth", profile, segs, pal["body"], col, smooth=False, bevel_width=0.008)
        make_frustum(
            "PlinthCollar",
            radius1=0.315,
            radius2=0.315,
            depth=0.028,
            segments=8,
            center=(0.0, 0.0, 0.095 + tier_height * 0.5),
            material=pal["accent"],
            collection=col,
            smooth=False,
            bevel_width=0.004,
        )
        return 0.145 + tier_height


def _build_roman_p(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Římský pěšec: zakřivený štít Scutum s puklicí a pevně připojeným Pilem."""
    shield_pivot = make_parented_weapon("ScutumPivot", col, (0.0, -0.02, base_z), (6.0, 0.0, 0.0))

    bm = bmesh.new()
    segs = 20
    r = 0.28
    thick = 0.044
    ang_span = math.radians(82.0)
    z0 = 0.0
    z1 = 0.76

    outer_bot, outer_top, inner_bot, inner_top = [], [], [], []
    for i in range(segs + 1):
        t = -0.5 + i / segs
        a = -math.pi * 0.5 + t * ang_span
        ca, sa = math.cos(a), math.sin(a)
        ox, oy = (r + thick * 0.5) * ca, (r + thick * 0.5) * sa + 0.17
        ix, iy = (r - thick * 0.5) * ca, (r - thick * 0.5) * sa + 0.17
        outer_bot.append(bm.verts.new((ox, oy, z0)))
        outer_top.append(bm.verts.new((ox, oy, z1)))
        inner_bot.append(bm.verts.new((ix, iy, z0)))
        inner_top.append(bm.verts.new((ix, iy, z1)))

    for i in range(segs):
        bm.faces.new((outer_bot[i], outer_bot[i + 1], outer_top[i + 1], outer_top[i]))
        bm.faces.new((inner_bot[i + 1], inner_bot[i], inner_top[i], inner_top[i + 1]))
        bm.faces.new((outer_top[i], outer_top[i + 1], inner_top[i + 1], inner_top[i]))
        bm.faces.new((inner_bot[i], inner_bot[i + 1], outer_bot[i + 1], outer_bot[i]))
    bm.faces.new((inner_bot[0], outer_bot[0], outer_top[0], inner_top[0]))
    bm.faces.new((outer_bot[-1], inner_bot[-1], inner_top[-1], outer_top[-1]))

    scutum_body = _finalize_mesh_object("ScutumBody", bm, pal["body"], col, smooth=True, edge_split_deg=35.0)
    attach_to_pivot(scutum_body, shield_pivot)

    for rim_tag, rz in (("Bot", 0.015), ("Top", 0.745)):
        bm_r = bmesh.new()
        rb_o, rt_o, rb_i, rt_i = [], [], [], []
        for i in range(segs + 1):
            t = -0.5 + i / segs
            a = -math.pi * 0.5 + t * (ang_span + math.radians(4.0))
            ca, sa = math.cos(a), math.sin(a)
            ox, oy = (r + 0.032) * ca, (r + 0.032) * sa + 0.17
            ix, iy = (r - 0.028) * ca, (r - 0.028) * sa + 0.17
            rb_o.append(bm_r.verts.new((ox, oy, rz - 0.020)))
            rt_o.append(bm_r.verts.new((ox, oy, rz + 0.020)))
            rb_i.append(bm_r.verts.new((ix, iy, rz - 0.020)))
            rt_i.append(bm_r.verts.new((ix, iy, rz + 0.020)))
        for i in range(segs):
            bm_r.faces.new((rb_o[i], rb_o[i + 1], rt_o[i + 1], rt_o[i]))
            bm_r.faces.new((rb_i[i + 1], rb_i[i], rt_i[i], rt_i[i + 1]))
            bm_r.faces.new((rt_o[i], rt_o[i + 1], rt_i[i + 1], rt_i[i]))
            bm_r.faces.new((rb_i[i], rb_i[i + 1], rb_o[i + 1], rb_o[i]))
        bm_r.faces.new((rb_i[0], rb_o[0], rt_o[0], rt_i[0]))
        bm_r.faces.new((rb_o[-1], rb_i[-1], rt_i[-1], rt_o[-1]))
        rim_obj = _finalize_mesh_object(f"ScutumRim_{rim_tag}", bm_r, pal["accent"], col, smooth=True, edge_split_deg=35.0)
        attach_to_pivot(rim_obj, shield_pivot)

    boss_plate = make_box("ScutumBossPlate", (0.14, 0.045, 0.22), (0.0, -0.11, 0.38), pal["accent"], col, bevel_width=0.008)
    attach_to_pivot(boss_plate, shield_pivot)
    umbo = make_sphere("ScutumUmbo", 0.075, (1.0, 0.72, 1.0), (0.0, -0.135, 0.38), pal["accent"], col)
    attach_to_pivot(umbo, shield_pivot)

    pilum_pivot = make_parented_weapon("PilumPivot", col, (0.08, 0.09, base_z), (-5.0, 14.0, 0.0))
    attach_to_pivot(make_frustum("PilumShaft", 0.025, 0.022, 0.74, 14, (0.0, 0.0, 0.37), pal["trim"], col), pilum_pivot)
    attach_to_pivot(make_frustum("PilumCollar", 0.036, 0.028, 0.06, 12, (0.0, 0.0, 0.74), pal["accent"], col), pilum_pivot)
    attach_to_pivot(make_frustum("PilumNeck", 0.015, 0.013, 0.22, 12, (0.0, 0.0, 0.86), pal["accent"], col), pilum_pivot)
    attach_to_pivot(make_frustum("PilumTip", 0.038, 0.002, 0.12, 4, (0.0, 0.0, 1.02), pal["accent"], col, smooth=False), pilum_pivot)


def _build_roman_r(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Římská věž: kamenná strážní věž Castellum s cimbuřím."""
    make_frustum(
        "TowerShaft",
        radius1=0.29,
        radius2=0.25,
        depth=0.76,
        segments=4,
        center=(0.0, 0.0, base_z + 0.38),
        material=pal["body"],
        collection=col,
        rotation=(0.0, 0.0, math.radians(45.0)),
        smooth=False,
        bevel_width=0.012,
    )
    make_box("TowerMidBand", (0.41, 0.41, 0.045), (0.0, 0.0, base_z + 0.44), pal["accent"], col, bevel_width=0.006)
    make_frustum(
        "TowerCornice",
        radius1=0.26,
        radius2=0.33,
        depth=0.11,
        segments=4,
        center=(0.0, 0.0, base_z + 0.81),
        material=pal["trim"],
        collection=col,
        rotation=(0.0, 0.0, math.radians(45.0)),
        smooth=False,
        bevel_width=0.008,
    )
    make_box("TowerDeck", (0.47, 0.47, 0.06), (0.0, 0.0, base_z + 0.89), pal["body"], col, bevel_width=0.008)

    merlon_coords = [
        (-0.18, -0.18), (0.0, -0.18), (0.18, -0.18),
        (0.18, 0.0), (0.18, 0.18),
        (0.0, 0.18), (-0.18, 0.18), (-0.18, 0.0),
    ]
    for i, (mx, my) in enumerate(merlon_coords):
        is_corner = abs(mx) > 0.1 and abs(my) > 0.1
        make_box(
            f"Merlon_{i}",
            size=(0.11 if is_corner else 0.10, 0.11 if is_corner else 0.10, 0.18 if is_corner else 0.15),
            center=(mx, my, base_z + (1.01 if is_corner else 0.995)),
            material=pal["body"],
            collection=col,
            bevel_width=0.007,
        )

    for side_rot in (0.0, math.radians(90.0), math.radians(180.0), math.radians(270.0)):
        r_mat = Matrix.Rotation(side_rot, 3, "Z")
        pos = r_mat @ Vector((0.0, -0.19, base_z + 0.60))
        make_box(
            f"SlitFrame_{int(math.degrees(side_rot))}",
            size=(0.055, 0.03, 0.17),
            center=(pos.x, pos.y, pos.z),
            material=pal["accent"],
            collection=col,
            rotation=(0.0, 0.0, side_rot),
            bevel_width=0.004,
        )


def _build_roman_n(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Římský jezdec: stylizovaná přilba Galea s výrazným příčným chocholem (crista) na sloupu."""
    col_profile = [
        (0.22, base_z),
        (0.22, base_z + 0.05),
        (0.16, base_z + 0.10),
        (0.14, base_z + 0.50),
        (0.20, base_z + 0.56),
        (0.22, base_z + 0.61),
    ]
    make_lathe("HelmetPedestal", col_profile, 16, pal["trim"], col, smooth=False, bevel_width=0.005)
    make_torus_ring("PedestalBand", 0.165, 0.016, 32, 10, pal["accent"], col, location=(0.0, 0.0, base_z + 0.53))

    hz = base_z + 0.78
    make_sphere("GaleaDome", 0.22, (0.95, 1.10, 1.05), (0.0, 0.0, hz), pal["body"], col)
    make_torus_ring("GaleaBrow", 0.215, 0.024, 32, 12, pal["accent"], col, location=(0.0, -0.02, hz - 0.02), rotation=(math.radians(8.0), 0.0, 0.0))
    make_box("GaleaNeckGuard", (0.30, 0.18, 0.045), (0.0, 0.20, hz - 0.12), pal["accent"], col, rotation=(math.radians(-28.0), 0.0, 0.0), bevel_width=0.01)

    for sx in (-1.0, 1.0):
        make_box(
            f"CheekGuard_{int(sx)}",
            size=(0.048, 0.13, 0.18),
            center=(sx * 0.175, -0.08, hz - 0.11),
            material=pal["accent"],
            collection=col,
            rotation=(math.radians(-6.0), sx * math.radians(-12.0), sx * math.radians(16.0)),
            bevel_width=0.008,
        )

    make_box("CristaMount", (0.14, 0.055, 0.09), (0.0, 0.0, hz + 0.22), pal["accent"], col, bevel_width=0.006)
    fan_pts: list[tuple[float, float]] = []
    segs = 20
    inner_r = 0.09
    outer_r = 0.34
    for i in range(segs + 1):
        a = math.radians(168.0 - 156.0 * (i / segs))
        fan_pts.append((outer_r * math.cos(a), outer_r * math.sin(a)))
    for i in range(segs, -1, -1):
        a = math.radians(168.0 - 156.0 * (i / segs))
        fan_pts.append((inner_r * math.cos(a), inner_r * math.sin(a)))

    make_extruded_polygon(
        "GaleaCristaFan",
        fan_pts,
        depth=0.06,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, hz + 0.19),
        rotation=(math.radians(90.0), 0.0, 0.0),
        smooth=False,
        bevel_width=0.008,
    )


def _build_roman_b(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Římský střelec: Signum / praporec s orlem (Aquila) a věncem."""
    make_frustum("SignumSocket", 0.17, 0.10, 0.15, 24, (0.0, 0.0, base_z + 0.075), pal["trim"], col)
    make_frustum("SignumPole", 0.044, 0.036, 1.08, 18, (0.0, 0.0, base_z + 0.58), pal["body"], col)

    for dz, rad in ((0.35, 0.090), (0.56, 0.100)):
        make_frustum(
            f"Phalera_{dz:.2f}",
            radius1=rad,
            radius2=rad,
            depth=0.040,
            segments=24,
            center=(0.0, -0.025, base_z + dz),
            material=pal["accent"],
            collection=col,
            rotation=(math.radians(90.0), 0.0, 0.0),
        )

    bar_z = base_z + 0.80
    make_box("Crossbar", (0.48, 0.05, 0.05), (0.0, 0.0, bar_z), pal["accent"], col, bevel_width=0.007)
    for sx in (-1.0, 1.0):
        make_frustum(f"Pendant_{int(sx)}", 0.016, 0.030, 0.16, 12, (sx * 0.21, 0.0, bar_z - 0.10), pal["accent"], col)

    wreath_z = base_z + 1.03
    make_torus_ring("LaurelWreath", 0.16, 0.034, 32, 12, pal["accent"], col, location=(0.0, 0.0, wreath_z), rotation=(math.radians(90.0), 0.0, 0.0))

    aq_z = base_z + 1.24
    make_sphere("AquilaBody", 0.075, (0.95, 0.9, 1.55), (0.0, 0.0, aq_z), pal["accent"], col)
    make_sphere("AquilaHead", 0.050, (0.9, 1.15, 1.0), (0.0, -0.035, aq_z + 0.12), pal["accent"], col)
    make_frustum("AquilaBeak", 0.024, 0.002, 0.06, 8, (0.0, -0.095, aq_z + 0.11), pal["accent"], col, rotation=(math.radians(102.0), 0.0, 0.0))

    wing_poly = [(0.0, -0.02), (0.29, 0.16), (0.33, 0.08), (0.25, -0.05), (0.04, -0.09)]
    for sx in (-1.0, 1.0):
        pts = [(sx * x, y) for x, y in wing_poly]
        if sx < 0:
            pts.reverse()
        make_extruded_polygon(
            f"AquilaWing_{int(sx)}",
            pts,
            depth=0.040,
            material=pal["accent"],
            collection=col,
            location=(sx * 0.03, 0.01, aq_z + 0.05),
            rotation=(math.radians(82.0), 0.0, sx * math.radians(12.0)),
            bevel_width=0.005,
        )


def _build_roman_q(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Římská dáma: sošná Augusta s výrazným diadémem a pevně drženým žezlem."""
    body_profile = [
        (0.24, base_z),
        (0.23, base_z + 0.25),
        (0.18, base_z + 0.58),
        (0.14, base_z + 0.78),
        (0.20, base_z + 0.94),
        (0.18, base_z + 1.06),
        (0.08, base_z + 1.13),
    ]
    make_lathe("AugustaRobe", body_profile, 24, pal["body"], col, smooth=True, edge_split_deg=36.0)
    make_frustum("AugustaMantle", 0.225, 0.165, 0.48, 16, (-0.02, 0.03, base_z + 0.76), pal["trim"], col, rotation=(math.radians(5.0), math.radians(-6.0), 0.0))

    head_z = base_z + 1.24
    make_sphere("AugustaHead", 0.115, (0.92, 0.96, 1.12), (0.0, 0.0, head_z), pal["body"], col)
    make_torus_ring("AugustaBelt", 0.150, 0.019, 32, 10, pal["accent"], col, location=(0.0, 0.0, base_z + 0.77))

    diadem_poly = [
        (-0.15, 0.0), (-0.17, 0.13), (-0.09, 0.08),
        (-0.05, 0.18), (0.0, 0.11),
        (0.05, 0.18), (0.09, 0.08), (0.17, 0.13), (0.15, 0.0),
    ]
    make_extruded_polygon("AugustaDiadem", diadem_poly, 0.05, pal["accent"], col, location=(0.0, -0.04, head_z + 0.10), rotation=(math.radians(78.0), 0.0, 0.0), bevel_width=0.005)
    make_torus_ring("AugustaDiademBand", 0.112, 0.018, 28, 10, pal["accent"], col, location=(0.0, 0.0, head_z + 0.09))

    make_frustum("AugustaArm", 0.042, 0.036, 0.18, 12, (0.17, -0.02, base_z + 0.94), pal["body"], col, rotation=(0.0, math.radians(-58.0), 0.0))
    make_frustum("AugustaScepter", 0.020, 0.018, 1.20, 14, (0.21, -0.04, base_z + 0.62), pal["accent"], col)
    make_sphere("AugustaScepterOrb", 0.045, (1.0, 1.0, 1.0), (0.21, -0.04, base_z + 1.24), pal["accent"], col)


def _build_roman_k(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Římský král: dominantní Imperátor s vavřínovou korunou a pevně napojeným žezlem."""
    body_profile = [
        (0.25, base_z),
        (0.23, base_z + 0.42),
        (0.18, base_z + 0.68),
        (0.25, base_z + 1.02),
        (0.22, base_z + 1.15),
        (0.10, base_z + 1.22),
    ]
    make_lathe("ImperatorTorso", body_profile, 24, pal["body"], col, smooth=True, edge_split_deg=36.0)
    make_frustum("ImperatorCloak", 0.27, 0.20, 0.92, 18, (0.0, 0.06, base_z + 0.56), pal["trim"], col)

    for sx in (-1.0, 1.0):
        make_sphere(f"Pauldron_{int(sx)}", 0.10, (1.0, 0.95, 0.78), (sx * 0.19, 0.0, base_z + 1.05), pal["accent"], col)
    make_torus_ring("ImperatorBelt", 0.19, 0.025, 32, 10, pal["accent"], col, location=(0.0, 0.0, base_z + 0.72))

    head_z = base_z + 1.35
    make_sphere("ImperatorHead", 0.125, (0.95, 0.98, 1.12), (0.0, 0.0, head_z), pal["body"], col)
    make_torus_ring("LaurelCrownBase", 0.132, 0.026, 32, 12, pal["accent"], col, location=(0.0, 0.0, head_z + 0.09))

    for i in range(9):
        ang = math.radians(-160.0 + 320.0 * i / 8.0)
        rx = 0.132 * math.cos(ang)
        ry = 0.132 * math.sin(ang)
        make_frustum(
            f"CrownRay_{i}",
            radius1=0.026,
            radius2=0.004,
            depth=0.13,
            segments=6,
            center=(rx, ry, head_z + 0.18),
            material=pal["accent"],
            collection=col,
            rotation=(math.radians(-12.0) * math.sin(ang), math.radians(12.0) * math.cos(ang), 0.0),
            smooth=False,
        )
    make_sphere("CrownFinialOrb", 0.056, (1.0, 1.0, 1.0), (0.0, 0.0, head_z + 0.28), pal["accent"], col)

    make_frustum("ImperatorArm", 0.05, 0.042, 0.22, 12, (-0.21, -0.05, base_z + 0.98), pal["body"], col, rotation=(0.0, math.radians(56.0), 0.0))
    make_frustum("ImperatorScepter", 0.024, 0.020, 1.42, 14, (-0.24, -0.07, base_z + 0.72), pal["accent"], col)
    make_frustum("ImperatorScepterHead", 0.058, 0.022, 0.13, 8, (-0.24, -0.07, base_z + 1.48), pal["accent"], col, smooth=False)


def _build_german_p(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Germánský pěšec: kulatý štít s kuželovou puklicí a pevně spojeným oštěpem/sekerou."""
    shield_pivot = make_parented_weapon("RoundShieldPivot", col, (0.0, -0.03, base_z + 0.37), (76.0, 0.0, 0.0))
    attach_to_pivot(make_frustum("RoundShieldBody", 0.31, 0.31, 0.048, 28, (0.0, 0.0, 0.0), pal["body"], col), shield_pivot)
    attach_to_pivot(make_torus_ring("RoundShieldRim", 0.305, 0.024, 28, 10, pal["accent"], col), shield_pivot)
    attach_to_pivot(make_frustum("ShieldConeBoss", 0.105, 0.015, 0.13, 18, (0.0, 0.0, -0.065), pal["accent"], col, rotation=(math.radians(180.0), 0.0, 0.0)), shield_pivot)

    spear_pivot = make_parented_weapon("SpearPivot", col, (-0.06, 0.09, base_z), (6.0, -18.0, 0.0))
    attach_to_pivot(make_frustum("SpearShaft", 0.025, 0.022, 0.88, 12, (0.0, 0.0, 0.44), pal["trim"], col), spear_pivot)
    attach_to_pivot(make_frustum("SpearSocket", 0.034, 0.026, 0.08, 10, (0.0, 0.0, 0.88), pal["accent"], col), spear_pivot)
    attach_to_pivot(make_frustum("SpearHead", 0.056, 0.003, 0.18, 4, (0.0, 0.0, 1.00), pal["accent"], col, smooth=False), spear_pivot)

    axe_pivot = make_parented_weapon("AxePivot", col, (0.08, 0.08, base_z), (4.0, 18.0, 0.0))
    attach_to_pivot(make_frustum("AxeShaft", 0.025, 0.023, 0.82, 12, (0.0, 0.0, 0.41), pal["trim"], col), axe_pivot)
    axe_blade = [(-0.02, -0.04), (0.16, -0.10), (0.18, 0.06), (-0.02, 0.05)]
    attach_to_pivot(
        make_extruded_polygon("AxeBlade", axe_blade, 0.034, pal["accent"], col, location=(0.02, 0.0, 0.74), rotation=(math.radians(90.0), 0.0, 0.0), bevel_width=0.004),
        axe_pivot,
    )


def _build_german_r(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Germánská věž: palisádová věž ze zašpičatělých kůlů s železnými obručemi."""
    make_frustum("PalisadeCore", 0.25, 0.22, 0.72, 8, (0.0, 0.0, base_z + 0.36), pal["trim"], col, smooth=False)

    num_stakes = 10
    for i in range(num_stakes):
        ang = 2.0 * math.pi * i / num_stakes
        r = 0.235
        sx = r * math.cos(ang)
        sy = r * math.sin(ang)
        h = 0.86 if i % 2 == 0 else 0.78
        make_frustum(f"Stake_{i}", 0.058, 0.052, h, 8, (sx, sy, base_z + h * 0.5), pal["body"], col, smooth=False, bevel_width=0.004)
        make_frustum(f"StakeTip_{i}", 0.052, 0.004, 0.14, 8, (sx, sy, base_z + h + 0.07), pal["body"], col, smooth=False)

    for bz, rad in ((0.22, 0.29), (0.62, 0.275)):
        make_frustum(f"IronBand_{bz:.2f}", rad, rad, 0.06, 10, (0.0, 0.0, base_z + bz), pal["accent"], col, smooth=False, bevel_width=0.005)

    make_frustum("WatchPlatform", 0.28, 0.30, 0.08, 8, (0.0, 0.0, base_z + 0.72), pal["body"], col, smooth=False, bevel_width=0.006)


def _build_german_n(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Germánský jezdec: válečnický Spangenhelm s výraznými rohy na tesaném sloupu."""
    col_prof = [
        (0.24, base_z),
        (0.20, base_z + 0.10),
        (0.16, base_z + 0.52),
        (0.22, base_z + 0.59),
    ]
    make_lathe("WarPillar", col_prof, 8, pal["trim"], col, smooth=False, bevel_width=0.006)

    hz = base_z + 0.76
    helm_prof = [
        (0.21, hz - 0.16),
        (0.21, hz + 0.02),
        (0.16, hz + 0.18),
        (0.06, hz + 0.28),
        (0.01, hz + 0.31),
    ]
    make_lathe("Spangenhelm", helm_prof, 12, pal["body"], col, smooth=False, bevel_width=0.005)
    make_frustum("HelmBrowBand", 0.222, 0.222, 0.055, 12, (0.0, 0.0, hz - 0.06), pal["accent"], col, smooth=False)
    make_box("NasalBar", (0.045, 0.04, 0.22), (0.0, -0.22, hz - 0.10), pal["accent"], col, bevel_width=0.005)

    horn_poly = [
        (-0.04, -0.04), (0.14, 0.0), (0.25, 0.14), (0.28, 0.36),
        (0.23, 0.44), (0.18, 0.32), (0.15, 0.17), (-0.02, 0.06),
    ]
    for sx in (-1.0, 1.0):
        pts = [(sx * x, y) for x, y in horn_poly]
        if sx < 0:
            pts.reverse()
        make_extruded_polygon(
            f"WarHorn_{int(sx)}",
            pts,
            depth=0.06,
            material=pal["accent"],
            collection=col,
            location=(sx * 0.15, 0.0, hz + 0.01),
            rotation=(math.radians(90.0), 0.0, 0.0),
            bevel_width=0.008,
        )


def _build_german_b(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Germánský střelec: vztyčený runový kámen (monolit s kovovou runou a obručí)."""
    make_frustum("CairnBase", 0.26, 0.21, 0.14, 7, (0.0, 0.0, base_z + 0.07), pal["trim"], col, smooth=False, bevel_width=0.012)

    monolith_poly = [
        (-0.18, -0.10), (0.18, -0.10),
        (0.21, 0.0), (0.16, 0.11),
        (-0.14, 0.11), (-0.21, 0.02),
    ]
    bm = bmesh.new()
    h = 1.12
    bot = [bm.verts.new((x, y, base_z + 0.10)) for x, y in monolith_poly]
    mid = [bm.verts.new((x * 0.88, y * 0.88, base_z + 0.85)) for x, y in monolith_poly]
    top = [bm.verts.new((x * 0.42 + 0.02, y * 0.48, base_z + h)) for x, y in monolith_poly]
    n = len(monolith_poly)
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], mid[j], mid[i]))
        bm.faces.new((mid[i], mid[j], top[j], top[i]))

    _finalize_mesh_object("RunestoneMonolith", bm, pal["body"], col, smooth=False, bevel_width=0.015)

    rune_z = base_z + 0.58
    make_box("RuneStem", (0.042, 0.035, 0.52), (0.0, -0.105, rune_z), pal["accent"], col, bevel_width=0.004)
    for sx in (-1.0, 1.0):
        make_box(
            f"RuneBranchTop_{int(sx)}",
            size=(0.036, 0.035, 0.22),
            center=(sx * 0.075, -0.105, rune_z + 0.14),
            material=pal["accent"],
            collection=col,
            rotation=(0.0, sx * math.radians(38.0), 0.0),
            bevel_width=0.004,
        )
    make_box(
        "RuneBranchLow",
        size=(0.036, 0.035, 0.19),
        center=(0.065, -0.105, rune_z - 0.05),
        material=pal["accent"],
        collection=col,
        rotation=(0.0, math.radians(-42.0), 0.0),
        bevel_width=0.004,
    )

    make_torus_ring("RunestoneRing", 0.105, 0.020, 24, 10, pal["accent"], col, location=(0.01, -0.01, base_z + 1.06), rotation=(math.radians(90.0), 0.0, 0.0))


def _build_german_q(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Germánská dáma: věštkyně Völva v dlouhém plášti s rituální holí."""
    cloak_prof = [
        (0.25, base_z),
        (0.23, base_z + 0.30),
        (0.18, base_z + 0.65),
        (0.15, base_z + 0.85),
        (0.21, base_z + 1.02),
        (0.14, base_z + 1.15),
    ]
    make_lathe("VolvaCloak", cloak_prof, 12, pal["body"], col, smooth=False, bevel_width=0.006)

    head_z = base_z + 1.25
    make_sphere("VolvaHood", 0.145, (1.0, 1.12, 1.18), (0.0, 0.02, head_z), pal["trim"], col)
    make_sphere("VolvaFace", 0.095, (0.88, 0.92, 1.05), (0.0, -0.05, head_z - 0.01), pal["body"], col)
    make_torus_ring("VolvaTorque", 0.15, 0.022, 24, 10, pal["accent"], col, location=(0.0, -0.01, base_z + 1.06))

    crescent_poly = [
        (-0.14, 0.14), (-0.11, 0.04), (0.0, 0.0),
        (0.11, 0.04), (0.14, 0.14), (0.08, 0.08),
        (0.0, 0.05), (-0.08, 0.08),
    ]
    make_extruded_polygon("VolvaCrown", crescent_poly, 0.04, pal["accent"], col, location=(0.0, -0.08, head_z + 0.08), rotation=(math.radians(80.0), 0.0, 0.0), bevel_width=0.004)

    make_frustum("VolvaArm", 0.044, 0.036, 0.18, 10, (0.17, -0.03, base_z + 0.95), pal["body"], col, rotation=(0.0, math.radians(-58.0), 0.0), smooth=False)
    make_frustum("VolvaStaff", 0.022, 0.018, 1.24, 10, (0.22, -0.04, base_z + 0.62), pal["trim"], col, smooth=False)
    make_torus_ring("VolvaStaffLoop", 0.09, 0.020, 24, 10, pal["accent"], col, location=(0.24, -0.04, base_z + 1.30), rotation=(math.radians(90.0), 0.0, 0.0))
    make_sphere("VolvaStaffCore", 0.038, (1.0, 1.0, 1.0), (0.24, -0.04, base_z + 1.30), pal["accent"], col)


def _build_german_k(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Germánský král: náčelník (Arminius) s oboustrannou sekerou a parožovou korunou."""
    body_prof = [
        (0.26, base_z),
        (0.23, base_z + 0.45),
        (0.19, base_z + 0.72),
        (0.27, base_z + 1.04),
        (0.23, base_z + 1.18),
        (0.11, base_z + 1.25),
    ]
    make_lathe("ChieftainBody", body_prof, 12, pal["body"], col, smooth=False, bevel_width=0.006)
    make_frustum("ChieftainFurCloak", 0.28, 0.22, 0.95, 10, (0.0, 0.07, base_z + 0.58), pal["trim"], col, smooth=False)
    make_torus_ring("ChieftainTorques", 0.20, 0.026, 24, 10, pal["accent"], col, location=(0.0, 0.0, base_z + 1.14))

    head_z = base_z + 1.36
    make_sphere("ChieftainHead", 0.125, (0.95, 0.98, 1.10), (0.0, 0.0, head_z), pal["body"], col)
    make_frustum("ChieftainCrownBand", 0.145, 0.155, 0.075, 10, (0.0, 0.0, head_z + 0.07), pal["accent"], col, smooth=False)

    antler_poly = [
        (-0.04, -0.02), (0.12, 0.04), (0.14, 0.16), (0.19, 0.18),
        (0.18, 0.08), (0.28, 0.19), (0.31, 0.36), (0.25, 0.33),
        (0.21, 0.22), (0.14, 0.34), (0.09, 0.28), (0.08, 0.11),
        (-0.04, 0.06),
    ]
    for sx in (-1.0, 1.0):
        pts = [(sx * x, y) for x, y in antler_poly]
        if sx < 0:
            pts.reverse()
        make_extruded_polygon(
            f"Antler_{int(sx)}",
            pts,
            depth=0.048,
            material=pal["accent"],
            collection=col,
            location=(sx * 0.09, 0.0, head_z + 0.07),
            rotation=(math.radians(90.0), 0.0, 0.0),
            bevel_width=0.006,
        )

    axe_x = -0.24
    axe_y = -0.07
    make_frustum("ChieftainArm", 0.052, 0.044, 0.22, 10, (-0.19, -0.04, base_z + 0.98), pal["body"], col, rotation=(0.0, math.radians(56.0), 0.0), smooth=False)
    make_frustum("GreatAxeShaft", 0.026, 0.023, 1.42, 10, (axe_x, axe_y, base_z + 0.72), pal["trim"], col, smooth=False)
    dbl_axe_poly = [
        (-0.20, -0.15), (-0.04, -0.06), (0.04, -0.06), (0.20, -0.15),
        (0.24, 0.0), (0.20, 0.15), (0.04, 0.06), (-0.04, 0.06),
        (-0.20, 0.15), (-0.24, 0.0),
    ]
    make_extruded_polygon(
        "GreatAxeHead",
        dbl_axe_poly,
        depth=0.050,
        material=pal["accent"],
        collection=col,
        location=(axe_x, axe_y, base_z + 1.24),
        rotation=(math.radians(90.0), 0.0, 0.0),
        bevel_width=0.006,
    )


def _build_classic_p(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Klasický pěšec Staunton: soustružený dřík, výrazný límec a kulová hlavička."""
    shaft_profile = [
        (0.255, base_z),
        (0.250, base_z + 0.045),
        (0.210, base_z + 0.10),
        (0.150, base_z + 0.24),
        (0.118, base_z + 0.40),
        (0.105, base_z + 0.50),
        (0.175, base_z + 0.545),
        (0.170, base_z + 0.575),
        (0.112, base_z + 0.60),
        (0.118, base_z + 0.63),
    ]
    make_lathe("ClassicPawnShaft", shaft_profile, 48, pal["body"], col, smooth=True, edge_split_deg=36.0)
    make_torus_ring(
        "ClassicPawnCollarRing",
        major_r=0.168,
        minor_r=0.014,
        major_seg=48,
        minor_seg=12,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.558),
    )
    make_sphere("ClassicPawnHead", 0.162, (1.0, 1.0, 1.02), (0.0, 0.0, base_z + 0.745), pal["body"], col, segments=36, rings=20)


def _build_classic_r(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Klasická věž Staunton: válcový dřík, rozšířená hlavice a 6 výrazných zubů cimbuří."""
    tower_profile = [
        (0.265, base_z),
        (0.260, base_z + 0.05),
        (0.220, base_z + 0.12),
        (0.195, base_z + 0.42),
        (0.185, base_z + 0.62),
        (0.215, base_z + 0.69),
        (0.262, base_z + 0.75),
        (0.268, base_z + 0.85),
        (0.185, base_z + 0.85),
        (0.175, base_z + 0.77),
        (0.010, base_z + 0.77),
    ]
    make_lathe("ClassicRookBody", tower_profile, 48, pal["body"], col, smooth=True, edge_split_deg=34.0)
    make_torus_ring(
        "ClassicRookRing",
        major_r=0.205,
        minor_r=0.016,
        major_seg=48,
        minor_seg=12,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.665),
    )

    num_merlons = 6
    merlon_r = 0.222
    for i in range(num_merlons):
        ang = 2.0 * math.pi * i / num_merlons + math.radians(15.0)
        mx = merlon_r * math.cos(ang)
        my = merlon_r * math.sin(ang)
        make_box(
            f"ClassicMerlon_{i}",
            size=(0.088, 0.122, 0.155),
            center=(mx, my, base_z + 0.915),
            material=pal["body"],
            collection=col,
            rotation=(0.0, 0.0, ang),
            bevel_width=0.008,
        )


def _build_classic_n(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Klasický jezdec Staunton: architektonicky zkosený profil koňské hlavy a klenuté šíje."""
    ped_profile = [
        (0.265, base_z),
        (0.260, base_z + 0.05),
        (0.222, base_z + 0.13),
        (0.218, base_z + 0.17),
    ]
    make_lathe("ClassicKnightPedestal", ped_profile, 48, pal["body"], col, smooth=True, edge_split_deg=34.0)
    make_torus_ring(
        "ClassicKnightRing",
        major_r=0.226,
        minor_r=0.015,
        major_seg=48,
        minor_seg=12,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.145),
    )

    # Hlavní 2.5D/3D silueta koně v rovině X-Z (otočeno o -15° kolem Z pro čistý tříčtvrteční úhel)
    knight_rot = (math.radians(90.0), 0.0, math.radians(-15.0))
    horse_z = base_z + 0.155
    horse_poly = [
        (-0.20, 0.00),   # zadní pata šíje
        (0.20, 0.00),    # přední pata hrudi
        (0.21, 0.16),    # spodní hruď
        (0.14, 0.34),    # klenutí krku vpředu
        (0.06, 0.44),    # podbradek / hrdlo
        (0.19, 0.39),    # dolní čelist
        (0.28, 0.43),    # spodní hrana čenichu
        (0.30, 0.53),    # přední ploška čenichu
        (0.15, 0.69),    # čelo / nosní hřbet
        (0.08, 0.84),    # přední hrana uší
        (0.01, 0.90),    # špička uší
        (-0.06, 0.79),   # temeno za ušima
        (-0.18, 0.66),   # horní oblouk hřívy
        (-0.24, 0.44),   # střední oblouk šíje
        (-0.25, 0.20),   # spodní šíje
    ]
    make_extruded_polygon(
        "ClassicKnightBody",
        horse_poly,
        depth=0.21,
        material=pal["body"],
        collection=col,
        location=(0.0, 0.0, horse_z),
        rotation=knight_rot,
        smooth=False,
        bevel_width=0.018,
        edge_split_deg=42.0,
    )

    # Mírně zúžená horní vrstva obličeje/šíje pro plastické zkosení stran
    cheek_poly = [
        (-0.15, 0.04),
        (0.15, 0.04),
        (0.15, 0.22),
        (0.07, 0.41),
        (0.22, 0.43),
        (0.25, 0.51),
        (0.12, 0.66),
        (0.05, 0.78),
        (-0.04, 0.76),
        (-0.14, 0.61),
        (-0.20, 0.40),
        (-0.20, 0.18),
    ]
    make_extruded_polygon(
        "ClassicKnightFacet",
        cheek_poly,
        depth=0.255,
        material=pal["body"],
        collection=col,
        location=(0.0, 0.0, horse_z),
        rotation=knight_rot,
        smooth=False,
        bevel_width=0.014,
        edge_split_deg=42.0,
    )

    # Kontrastní hřeben hřívy a špičaté uši pro jasně čitelnou šíji
    mane_poly = [
        (-0.20, 0.04),
        (-0.14, 0.06),
        (-0.16, 0.28),
        (-0.13, 0.50),
        (-0.08, 0.69),
        (-0.02, 0.82),
        (-0.07, 0.80),
        (-0.19, 0.66),
        (-0.25, 0.44),
        (-0.26, 0.20),
    ]
    make_extruded_polygon(
        "ClassicKnightMane",
        mane_poly,
        depth=0.075,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, horse_z),
        rotation=knight_rot,
        smooth=False,
        bevel_width=0.008,
    )

    ear_poly = [(0.00, 0.77), (0.08, 0.82), (0.02, 0.94), (-0.05, 0.82)]
    for side in (-0.065, 0.065):
        off_x = -side * math.sin(math.radians(-15.0))
        off_y = side * math.cos(math.radians(-15.0))
        make_extruded_polygon(
            f"ClassicKnightEar_{side:+.3f}",
            ear_poly,
            depth=0.042,
            material=pal["body"],
            collection=col,
            location=(off_x, off_y, horse_z),
            rotation=knight_rot,
            smooth=False,
            bevel_width=0.006,
        )


def _build_classic_b(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Klasický střelec Staunton: štíhlý dřík, límec, biskupská mitra se šikmým zářezem a kuličkou."""
    shaft_profile = [
        (0.250, base_z),
        (0.244, base_z + 0.045),
        (0.195, base_z + 0.11),
        (0.138, base_z + 0.30),
        (0.115, base_z + 0.48),
        (0.108, base_z + 0.56),
        (0.185, base_z + 0.605),
        (0.180, base_z + 0.635),
        (0.120, base_z + 0.66),
    ]
    make_lathe("ClassicBishopShaft", shaft_profile, 48, pal["body"], col, smooth=True, edge_split_deg=34.0)
    make_torus_ring(
        "ClassicBishopCollarRing",
        major_r=0.178,
        minor_r=0.015,
        major_seg=48,
        minor_seg=12,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.620),
    )

    # Biskupská mitra jako štíhlý vejčitý profil se šikmým boolean zářezem
    mitre_profile = [
        (0.120, base_z + 0.65),
        (0.168, base_z + 0.74),
        (0.184, base_z + 0.84),
        (0.166, base_z + 0.95),
        (0.115, base_z + 1.06),
        (0.056, base_z + 1.135),
        (0.025, base_z + 1.155),
    ]
    mitre_obj = make_lathe(
        "ClassicBishopMitre",
        mitre_profile,
        48,
        pal["body"],
        col,
        smooth=True,
        edge_split_deg=34.0,
    )

    # Zářez orientovaný směrem viditelným z izometrické kamery (+X / -Y bok po +35° rotaci pivotu)
    cutter = make_box(
        "ClassicBishopNotchCutter",
        size=(0.30, 0.24, 0.052),
        center=(0.125, -0.03, base_z + 0.975),
        material=pal["accent"],
        collection=col,
        rotation=(0.0, math.radians(-42.0), math.radians(-12.0)),
        bevel_width=0.0,
    )
    cutter.hide_render = True
    cutter.hide_viewport = True
    cutter.display_type = "WIRE"

    bool_mod = mitre_obj.modifiers.new(name="MiterNotch", type="BOOLEAN")
    bool_mod.operation = "DIFFERENCE"
    bool_mod.object = cutter
    bool_mod.solver = "FLOAT"

    make_sphere(
        "ClassicBishopFinial",
        0.052,
        (1.0, 1.0, 1.0),
        (0.0, 0.0, base_z + 1.195),
        pal["accent"],
        col,
        segments=24,
        rings=14,
    )


def _build_classic_q(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Klasická dáma Staunton: štíhlá vysoká figura s bohatým límcem, zubatou korunkou a kuličkou."""
    queen_profile = [
        (0.258, base_z),
        (0.252, base_z + 0.05),
        (0.198, base_z + 0.14),
        (0.146, base_z + 0.42),
        (0.128, base_z + 0.66),
        (0.195, base_z + 0.72),
        (0.188, base_z + 0.755),
        (0.138, base_z + 0.785),
        (0.148, base_z + 0.85),
        (0.215, base_z + 1.02),
        (0.228, base_z + 1.08),
        (0.165, base_z + 1.08),
        (0.130, base_z + 1.04),
        (0.010, base_z + 1.04),
    ]
    make_lathe("ClassicQueenBody", queen_profile, 48, pal["body"], col, smooth=True, edge_split_deg=34.0)
    make_torus_ring(
        "ClassicQueenCollar",
        major_r=0.192,
        minor_r=0.016,
        major_seg=48,
        minor_seg=12,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.738),
    )
    make_torus_ring(
        "ClassicQueenUpperCollar",
        major_r=0.142,
        minor_r=0.012,
        major_seg=48,
        minor_seg=10,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.795),
    )

    # Zubatá korunka (8 špiček s perličkami) + vnitřní klenba se středovou kuličkou
    num_points = 8
    crown_r = 0.200
    for i in range(num_points):
        ang = 2.0 * math.pi * i / num_points
        px = crown_r * math.cos(ang)
        py = crown_r * math.sin(ang)
        make_frustum(
            f"ClassicQueenSpike_{i}",
            radius1=0.044,
            radius2=0.014,
            depth=0.135,
            segments=10,
            center=(px * 1.04, py * 1.04, base_z + 1.135),
            material=pal["body"],
            collection=col,
            rotation=(0.0, 0.0, ang),
            smooth=True,
        )
        make_sphere(
            f"ClassicQueenPearl_{i}",
            0.024,
            (1.0, 1.0, 1.0),
            (px * 1.07, py * 1.07, base_z + 1.215),
            pal["accent"],
            col,
            segments=14,
            rings=10,
        )

    make_sphere("ClassicQueenDome", 0.145, (1.0, 1.0, 0.72), (0.0, 0.0, base_z + 1.08), pal["body"], col, segments=32, rings=16)
    make_sphere("ClassicQueenOrb", 0.064, (1.0, 1.0, 1.0), (0.0, 0.0, base_z + 1.245), pal["accent"], col, segments=24, rings=14)


def _build_classic_k(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_z: float) -> None:
    """Klasický král Staunton: nejvyšší mohutná figura s límcem, královskou korunou a křížkem."""
    king_profile = [
        (0.275, base_z),
        (0.268, base_z + 0.055),
        (0.215, base_z + 0.15),
        (0.162, base_z + 0.45),
        (0.142, base_z + 0.70),
        (0.218, base_z + 0.76),
        (0.212, base_z + 0.798),
        (0.152, base_z + 0.83),
        (0.162, base_z + 0.89),
        (0.236, base_z + 1.08),
        (0.246, base_z + 1.15),
        (0.220, base_z + 1.185),
        (0.130, base_z + 1.195),
        (0.010, base_z + 1.20),
    ]
    make_lathe("ClassicKingBody", king_profile, 48, pal["body"], col, smooth=True, edge_split_deg=34.0)
    make_torus_ring(
        "ClassicKingCollar",
        major_r=0.215,
        minor_r=0.017,
        major_seg=48,
        minor_seg=12,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 0.778),
    )
    make_torus_ring(
        "ClassicKingUpperRing",
        major_r=0.240,
        minor_r=0.014,
        major_seg=48,
        minor_seg=10,
        material=pal["accent"],
        collection=col,
        location=(0.0, 0.0, base_z + 1.145),
    )
    make_sphere("ClassicKingCap", 0.175, (1.0, 1.0, 0.56), (0.0, 0.0, base_z + 1.175), pal["body"], col, segments=32, rings=16)

    # Čistý plastický křížek otočený čelem k izometrické kameře
    cross_rot_z = math.radians(-10.0)
    make_box(
        "ClassicKingCrossStem",
        size=(0.068, 0.060, 0.25),
        center=(0.0, 0.0, base_z + 1.345),
        material=pal["accent"],
        collection=col,
        rotation=(0.0, 0.0, cross_rot_z),
        bevel_width=0.008,
    )
    make_box(
        "ClassicKingCrossBar",
        size=(0.195, 0.060, 0.064),
        center=(0.0, 0.0, base_z + 1.375),
        material=pal["accent"],
        collection=col,
        rotation=(0.0, 0.0, cross_rot_z),
        bevel_width=0.008,
    )


PIECE_BUILDERS = {
    ("roman", "p"): (_build_roman_p, 0.0),
    ("roman", "r"): (_build_roman_r, 0.04),
    ("roman", "n"): (_build_roman_n, 0.04),
    ("roman", "b"): (_build_roman_b, 0.06),
    ("roman", "q"): (_build_roman_q, 0.10),
    ("roman", "k"): (_build_roman_k, 0.14),
    ("german", "p"): (_build_german_p, 0.0),
    ("german", "r"): (_build_german_r, 0.04),
    ("german", "n"): (_build_german_n, 0.04),
    ("german", "b"): (_build_german_b, 0.06),
    ("german", "q"): (_build_german_q, 0.10),
    ("german", "k"): (_build_german_k, 0.14),
    ("classic", "p"): (_build_classic_p, 0.0),
    ("classic", "r"): (_build_classic_r, 0.04),
    ("classic", "n"): (_build_classic_n, 0.04),
    ("classic", "b"): (_build_classic_b, 0.06),
    ("classic", "q"): (_build_classic_q, 0.10),
    ("classic", "k"): (_build_classic_k, 0.14),
}


def build_piece(
    faction: str,
    piece_type: str,
    palette: dict[str, bpy.types.Material],
    collection: bpy.types.Collection,
) -> None:
    builder_fn, tier_height = PIECE_BUILDERS[(faction, piece_type)]
    base_z = build_plinth(faction, tier_height, collection, palette)
    builder_fn(collection, palette, base_z)

    pivot = bpy.data.objects.new("PiecePivot", None)
    pivot.location = (0.0, 0.0, 0.0)
    collection.objects.link(pivot)
    for obj in list(collection.objects):
        if obj is not pivot and obj.parent is None:
            obj.parent = pivot
    pivot.rotation_euler = (0.0, 0.0, PIECE_FACING_Z)

    create_shadow_catcher(size=3.4, z_pos=-0.001, collection=collection)


# ==============================================================================
# Sestavení kontrolního archu preview_sheet.png přes bpy + numpy
# ==============================================================================


def generate_preview_sheet(piece_files: dict[str, Path], out_path: Path) -> None:
    """Složí 6x6 přehledový arch všech 36 figurek (Římani, Germáni, Klasické) bez externích knihoven."""
    cell_w, cell_h = PIECE_RES
    pad = 16
    cols = len(PIECE_TYPES)
    rows = len(FACTIONS) * len(COLORS)
    sheet_w = cols * cell_w + (cols + 1) * pad
    sheet_h = rows * cell_h + (rows + 1) * pad

    canvas = np.zeros((sheet_h, sheet_w, 4), dtype=np.float32)
    canvas[:, :, 0] = 0.22
    canvas[:, :, 1] = 0.24
    canvas[:, :, 2] = 0.28
    canvas[:, :, 3] = 1.0

    row_specs = [(faction, color) for faction in FACTIONS for color in COLORS]

    for row_idx, (faction, color) in enumerate(row_specs):
        y0 = sheet_h - (row_idx + 1) * (cell_h + pad)
        y1 = y0 + cell_h

        for col_idx, piece_type in enumerate(PIECE_TYPES):
            x0 = pad + col_idx * (cell_w + pad)
            x1 = x0 + cell_w

            canvas[y0:y1, x0:x1, :3] = np.array([0.16, 0.175, 0.205], dtype=np.float32)

            key = f"{faction}_{color}_{piece_type}"
            img = bpy.data.images.load(str(piece_files[key]), check_existing=False)
            pixels = np.array(img.pixels[:], dtype=np.float32).reshape((cell_h, cell_w, 4))
            bpy.data.images.remove(img)

            alpha = pixels[:, :, 3:4]
            canvas[y0:y1, x0:x1, :3] = pixels[:, :, :3] * alpha + canvas[y0:y1, x0:x1, :3] * (1.0 - alpha)
            canvas[y0:y1, x0:x1, 3] = 1.0

    out_img = bpy.data.images.new("PreviewSheet", width=sheet_w, height=sheet_h, alpha=True)
    out_img.pixels.foreach_set(canvas.ravel())
    out_img.filepath_raw = str(out_path)
    out_img.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(out_img)


# ==============================================================================
# Hlavní běh pipeline
# ==============================================================================


def parse_cli_args() -> tuple[set[str] | None, set[str] | None, bool, bool]:
    """Přečte volitelné parametry `--only key1 ...`, `--faction classic ...`, `--boards-only` a `--export-glb` za `--`."""
    if "--" not in sys.argv:
        return None, None, False, False
    script_args = sys.argv[sys.argv.index("--") + 1 :]
    boards_only = "--boards-only" in script_args
    export_glb = "--export-glb" in script_args

    only_keys: set[str] | None = None
    if "--only" in script_args:
        idx = script_args.index("--only")
        keys: set[str] = set()
        for arg in script_args[idx + 1 :]:
            if arg.startswith("-"):
                break
            if arg.strip():
                keys.add(arg.strip())
        if keys:
            only_keys = keys

    only_factions: set[str] | None = None
    if "--faction" in script_args:
        idx = script_args.index("--faction")
        factions: set[str] = set()
        for arg in script_args[idx + 1 :]:
            if arg.startswith("-"):
                break
            val = arg.strip().lower()
            if val in FACTIONS:
                factions.add(val)
        if factions:
            only_factions = factions

    return only_keys, only_factions, boards_only, export_glb


def render_board_views(
    scene: bpy.types.Scene,
    cam_obj: bpy.types.Object,
    board_col: bpy.types.Collection,
) -> dict[str, dict]:
    """Vyrenderuje 4 rohové izometrické pohledy (0/90/180/270) a 1 taktický pohled shora."""
    board_mats = build_board_materials()
    board_pivot = build_board(board_col, board_mats)
    scene.cycles.samples = BOARD_SAMPLES

    views: dict[str, dict] = {}
    iso_angles = [
        ("iso_0", 0, "board_0.png"),
        ("iso_90", 90, "board_90.png"),
        ("iso_180", 180, "board_180.png"),
        ("iso_270", 270, "board_270.png"),
    ]

    configure_camera(cam_obj, BOARD_TARGET, BOARD_ORTHO_SCALE, BOARD_RES, CAM_EULER)
    for view_id, deg, filename in iso_angles:
        rot_rad = math.radians(deg)
        board_pivot.rotation_euler = (0.0, 0.0, rot_rad)
        bpy.context.view_layer.update()

        out_path = ASSETS_DIR / filename
        scene.render.filepath = str(out_path)
        bpy.ops.render.render(write_still=True)

        if view_id == "iso_0":
            shutil.copyfile(out_path, BOARD_PATH)

        views[view_id] = {
            "file": f"assets/{filename}",
            "width": BOARD_RES[0],
            "height": BOARD_RES[1],
            "orthoScale": BOARD_ORTHO_SCALE,
            "pieceOrthoScale": PIECE_ORTHO_SCALE,
            "scaleToBoardWidth": round(PIECE_ORTHO_SCALE / BOARD_ORTHO_SCALE, 8),
            "isTopDown": False,
            "squares": compute_board_squares(scene, cam_obj, rot_rad),
        }

    # 5. pohled: kolmo shora (kamera X=0, Y=0, Z=0, deska 0°)
    board_pivot.rotation_euler = (0.0, 0.0, 0.0)
    configure_camera(cam_obj, TOP_BOARD_TARGET, TOP_BOARD_ORTHO_SCALE, TOP_BOARD_RES, TOP_CAM_EULER)
    top_path = ASSETS_DIR / "board_top.png"
    scene.render.filepath = str(top_path)
    bpy.ops.render.render(write_still=True)

    views["top_down"] = {
        "file": "assets/board_top.png",
        "width": TOP_BOARD_RES[0],
        "height": TOP_BOARD_RES[1],
        "orthoScale": TOP_BOARD_ORTHO_SCALE,
        "pieceOrthoScale": PIECE_ORTHO_SCALE,
        "scaleToBoardWidth": round(PIECE_ORTHO_SCALE / TOP_BOARD_ORTHO_SCALE, 8),
        "isTopDown": True,
        "squares": compute_board_squares(scene, cam_obj, 0.0),
    }

    remove_collection_objects(board_col)
    return views


def main() -> None:
    only_keys, only_factions, boards_only, export_glb = parse_cli_args()
    if export_glb:
        scripts_dir = str(Path(__file__).resolve().parent)
        if scripts_dir not in sys.path:
            sys.path.insert(0, scripts_dir)
        import export_glb as glb_exporter

        glb_exporter.export_all_glb(
            sys.modules[__name__],
            only_factions=only_factions,
            boards_only=boards_only,
        )
        return

    os.makedirs(PIECES_DIR, exist_ok=True)
    clear_scene()

    scene = bpy.context.scene
    setup_render_engine(scene)
    setup_world(scene)

    rig_col = get_or_create_collection("Rig")
    board_col = get_or_create_collection("Board")
    piece_col = get_or_create_collection("Piece")

    setup_lighting(rig_col)
    cam_obj = create_ortho_camera(rig_col)

    views: dict[str, dict] = {}
    if only_keys is None and only_factions is None:
        views = render_board_views(scene, cam_obj, board_col)
    elif only_keys is None and MANIFEST_PATH.exists():
        existing_manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        views = existing_manifest.get("views", {})
    if only_keys is None and not views:
        views = render_board_views(scene, cam_obj, board_col)

    # Výpočet kotevního bodu figurky a případný render figurek
    configure_camera(cam_obj, PIECE_TARGET, PIECE_ORTHO_SCALE, PIECE_RES, CAM_EULER)
    ax, ay, _ = project_point(scene, cam_obj, Vector((0.0, 0.0, 0.0)))
    piece_anchor = {"x": round(ax, 6), "y": round(ay, 6)}

    pieces_manifest: dict[str, dict] = {}
    piece_files: dict[str, Path] = {}
    palettes = build_piece_palettes() if not boards_only else None
    scene.cycles.samples = PIECE_SAMPLES

    for faction in FACTIONS:
        for color in COLORS:
            for piece_type in PIECE_TYPES:
                key = f"{faction}_{color}_{piece_type}"
                out_file = PIECES_DIR / f"{key}.png"
                piece_files[key] = out_file

                should_render = (
                    not boards_only
                    and palettes is not None
                    and (only_keys is None or key in only_keys)
                    and (only_factions is None or faction in only_factions)
                )
                if should_render and palettes is not None:
                    pal = palettes["black_rook"] if (color == "black" and piece_type == "r") else palettes[color]
                    build_piece(faction, piece_type, pal, piece_col)
                    scene.render.filepath = str(out_file)
                    bpy.ops.render.render(write_still=True)
                    remove_collection_objects(piece_col)

                pieces_manifest[key] = {
                    "file": f"assets/pieces/{key}.png",
                    "width": PIECE_RES[0],
                    "height": PIECE_RES[1],
                    "anchor": piece_anchor,
                }

    if not boards_only:
        generate_preview_sheet(piece_files, PREVIEW_PATH)

    if only_keys is None and views:
        iso0 = views["iso_0"]
        manifest = {
            "version": 2,
            "board": {
                "file": "assets/board.png",
                "width": iso0["width"],
                "height": iso0["height"],
                "orthoScale": iso0["orthoScale"],
                "pieceOrthoScale": iso0["pieceOrthoScale"],
                "scaleToBoardWidth": iso0["scaleToBoardWidth"],
            },
            "squares": iso0["squares"],
            "views": views,
            "pieces": pieces_manifest,
        }
        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(
        f"Hotovo (boards_only={boards_only}, factions={sorted(only_factions) if only_factions else 'ALL'}, "
        f"only={sorted(only_keys) if only_keys else 'ALL'}): {MANIFEST_PATH}"
    )


if __name__ == "__main__":
    main()
