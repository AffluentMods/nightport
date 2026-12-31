"""Blender 4.0 Cycles. Pass a fresh export directory after -- and optionally --preview."""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :]
out = Path(args[0])
out.mkdir(parents=True, exist_ok=True)
preview = "--preview" in args
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = "CYCLES"
s.cycles.samples = 6 if preview else 48
s.cycles.use_denoising = True
s.cycles.seed = 7
s.render.resolution_x, s.render.resolution_y = 1080, 1350
s.render.resolution_percentage = 33 if preview else 100
s.render.image_settings.file_format = "PNG"
s.view_settings.view_transform = "AgX"
s.view_settings.exposure = 0
s.world = bpy.data.worlds.new("Black studio")
s.world.color = (0.002, 0.002, 0.002)


def surface(name, rgb, rough, metal=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Metallic"].default_value = metal
    return mat


lacquer = surface("Ink", (0.008, 0.009, 0.012), 0.18)
satin = surface("Satin", (0.026, 0.027, 0.032), 0.36, 0.55)
gold = surface("Brass", (0.86, 0.49, 0.18), 0.24, 0.83)
foil = surface("Champagne", (0.85, 0.66, 0.39), 0.36, 0.35)
floor = bpy.data.materials.new("Matte sweep")
floor.use_nodes = True
diffuse = floor.node_tree.nodes.new("ShaderNodeBsdfDiffuse")
diffuse.inputs["Color"].default_value = (0.001, 0.001, 0.002, 1)
floor.node_tree.links.new(
    diffuse.outputs[0], floor.node_tree.nodes["Material Output"].inputs[0]
)


def turn(name, profile, mat, ribs=0):
    count = 384
    vertices, faces = [], []
    for j, (z, radius) in enumerate(profile):
        for i in range(count):
            angle = i * math.tau / count
            r = radius + (0.009 * math.cos(ribs * angle) if ribs else 0)
            vertices.append((r * math.cos(angle), r * math.sin(angle), z))
            if j:
                a = (j - 1) * count + i
                b = (j - 1) * count + (i + 1) % count
                faces.append((a, b, b + count, a + count))
    faces.extend(
        [
            tuple(reversed(range(count))),
            tuple(range(len(vertices) - count, len(vertices))),
        ]
    )
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    for face in mesh.polygons:
        face.use_smooth = len(face.vertices) == 4
    obj = bpy.data.objects.new(name, mesh)
    s.collection.objects.link(obj)
    mesh.materials.append(mat)


turn(
    "Vessel",
    [
        (0, 0.76),
        (0.01, 0.81),
        (0.04, 0.85),
        (0.09, 0.875),
        (0.17, 0.88),
        (1.78, 0.88),
        (1.88, 0.874),
        (1.96, 0.85),
        (2.03, 0.799),
        (2.08, 0.71),
        (2.12, 0.55),
        (2.14, 0.42),
        (2.17, 0.39),
        (2.23, 0.39),
    ],
    lacquer,
)
turn("Foot", [(0.132, 0.879), (0.137, 0.882), (0.151, 0.882), (0.156, 0.879)], gold)
turn("Collar", [(2.18, 0.4), (2.19, 0.425), (2.29, 0.425), (2.3, 0.4)], gold)
turn("Crown", [(2.3, 0.52), (2.32, 0.55), (3.04, 0.55), (3.06, 0.52)], satin, 96)
turn("Rim", [(3.055, 0.52), (3.062, 0.53), (3.074, 0.53), (3.08, 0.51)], gold)
turn("Lid", [(3.08, 0.51), (3.09, 0.50)], satin)
bpy.ops.mesh.primitive_plane_add(size=200)
bpy.context.object.data.materials.append(floor)


def label(text, z, size, spacing):
    bpy.ops.object.text_add(location=(0, -0.882, z), rotation=(math.pi / 2, 0, 0))
    c = bpy.context.object.data
    c.body, c.size, c.space_character = text, size, spacing
    c.align_x, c.align_y = "CENTER", "CENTER"
    c.materials.append(foil)
    bpy.ops.object.convert(target="MESH")
    for v in bpy.context.object.data.vertices:
        theta = v.co.x / 0.882
        v.co.x = 0.882 * math.sin(theta)
        v.co.z = 0.882 * (math.cos(theta) - 1)


label("N O C T", 1.22, 0.205, 1.05)
label("0 7", 0.97, 0.11, 1.15)
label("E A U   D E   P A R F U M", 0.43, 0.052, 1)
bpy.ops.object.camera_add(location=(0, -9, 3.55))
s.camera = bpy.context.object
s.camera.data.lens = 76


def aim(obj, z):
    obj.rotation_euler = (
        (Vector((0, 0, z)) - obj.location).to_track_quat("-Z", "Y").to_euler()
    )


aim(s.camera, 1.52)


def panel(name, loc, w, h, power, color, z):
    bpy.ops.object.light_add(type="AREA", location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.data.shape = "RECTANGLE"
    obj.data.size, obj.data.size_y = w, h
    obj.data.energy, obj.data.color = power, color
    aim(obj, z)
    return obj


panel("Base", (0, -4, 5), 4, 2, 205, (1, 0.91, 0.78), 1)
left = panel("Cool strip", (-2.8, 1, 2.34), 1.15, 4.6, 390, (0.56, 0.76, 1), 2.34)
right = panel("Warm edge", (2.1, 1.65, 2.24), 0.55, 4.4, 340, (1, 0.60, 0.28), 2.24)
for name, enabled in [("Before", False), ("After", True)]:
    left.hide_render = right.hide_render = not enabled
    s.render.filepath = str(out / (name + ".png"))
    bpy.ops.render.render(write_still=True)
if not preview:
    s.render.filepath = "//After.png"
    s.render.use_overwrite = False
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "Noct.blend"))
