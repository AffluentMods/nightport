"""Run in Blender 4.0.1 on the supplied Noct.blend. Pass -- OUTPUT [preview]."""

import sys
from pathlib import Path
from math import pi
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :]
out = Path(args[0])
out.mkdir(parents=True, exist_ok=True)
s = bpy.context.scene
cam = s.camera
cam.rotation_euler = (pi / 2, 0, 0)
cam.data.sensor_fit = "VERTICAL"
cam.data.sensor_height = 36
s.render.resolution_x, s.render.resolution_y = 540, 675
s.render.resolution_percentage = 100
s.render.fps = 24
s.cycles.samples = 16
s.render.use_overwrite = True
s.frame_start, s.frame_end = 1, 49
bpy.ops.object.empty_add(location=(0, -0.882, 1.22))
target = bpy.context.object
target.name = "Label plane"
cam.data.dof.use_dof = True
cam.data.dof.focus_object = target
cam.data.dof.aperture_fstop = 4
brass = bpy.data.materials["Brass"]
glow = bpy.data.materials.new("Amber")
glow.use_nodes = True
nodes = glow.node_tree.nodes
em = nodes.new("ShaderNodeEmission")
em.inputs[0].default_value = (1, 0.43, 0.11, 1)
em.inputs[1].default_value = 3
glow.node_tree.links.new(em.outputs[0], nodes["Material Output"].inputs[0])
for r, mat in [(2.13, brass), (2.24, glow), (2.34, brass)]:
    bpy.ops.mesh.primitive_torus_add(
        major_radius=r,
        minor_radius=0.018 if mat == glow else 0.046,
        major_segments=192,
        minor_segments=16,
        location=(0, 4, 1.86),
        rotation=(pi / 2, 0, 0),
    )
    bpy.context.object.data.materials.append(mat)
for sign in [-1, 1]:
    for i in range(5):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=64,
            radius=0.1,
            depth=0.4 + 0.21 * i,
            location=(sign * (1.02 + 0.225 * i), -1.95, 0.2 + 0.105 * i),
        )
        bpy.context.object.data.materials.append(brass)
for frame in range(1, 50):
    u = (frame - 1) / 48
    lens = 24 + 61 * (3 * u * u - 2 * u**3)
    cam.data.lens = lens
    cam.location = (0, -0.882 - 4.35 * lens / 36, 1.5)
    cam.keyframe_insert("location", frame=frame)
    cam.data.keyframe_insert("lens", frame=frame)
for frame in [1, 25, 49] if "preview" in args else range(1, 50):
    s.frame_set(frame)
    a, b = [
        world_to_camera_view(s, cam, Vector((x, -0.882, 1.22))) for x in (-0.4, 0.4)
    ]
    assert abs((b.x - a.x) * 540 - 675 * 0.8 / 4.35) < 0.01
    s.render.filepath = str(out / f"{frame:03}.png")
    bpy.ops.render.render(write_still=True)
s.frame_set(1)
s.render.filepath = "//frames/"
bpy.ops.wm.save_as_mainfile(filepath=str(out / "Lens.blend"))

# A separate aperture comparison. Hold camera, subject and focus still.
s.frame_set(49)
for aperture in [1.4, 8]:
    cam.data.dof.aperture_fstop = aperture
    s.render.filepath = str(out / f"focus-{aperture}.png")
    bpy.ops.render.render(write_still=True)
