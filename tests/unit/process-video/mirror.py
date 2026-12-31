"""Blender 4.0 background mode. Pass -- OUTPUT. No external assets."""
import sys
import time
from pathlib import Path
import bpy

out = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
out.mkdir(exist_ok=False, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.world = bpy.data.worlds.new("Studio")
s.world.color = (.12, .12, .12)
s.render.resolution_x, s.render.resolution_y = 480, 320
s.render.resolution_percentage = 100
s.cycles.samples = 16
s.eevee.use_ssr = True
s.eevee.taa_render_samples = 16
bpy.ops.object.camera_add(location=(0, 0, 3))
s.camera = bpy.context.object
s.camera.data.lens = 42


def box(name, pos, scale, color, metal=0, emit=0):
    bpy.ops.mesh.primitive_cube_add(location=pos, scale=scale)
    obj = bpy.context.object
    obj.name = name
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF").inputs
    p["Base Color"].default_value = (*color, 1)
    p["Metallic"].default_value = metal
    p["Roughness"].default_value = .035 if metal else .5
    p["Emission Color"].default_value = (*color, 1)
    p["Emission Strength"].default_value = emit
    obj.data.materials.append(m)


box("Wall", (0, 0, -.12), (2, 2, .05), (.14, .21, .24))
box("Frame", (0, 0, -.04), (1.04, .68, .03), (.52, .22, .05))
box("Mirror", (0, 0, 0), (1, .64, .01), (.95, .95, .95), 1)
box("Behind camera", (.4, 0, 4), (.42, .65, .04), (1, .005, .001), emit=2)
bpy.ops.object.light_add(type="AREA", location=(-1, 1, 2))
bpy.context.object.data.energy = 65
for engine in ("CYCLES", "BLENDER_EEVEE", "PLANE"):
    if engine == "PLANE":
        bpy.ops.object.lightprobe_add(type="PLANAR", location=(0, 0, .02))
        probe = bpy.context.object
        probe.scale = (1.05, .7, 1)
        probe.data.clip_start = .001
    s.render.engine = "BLENDER_EEVEE" if engine == "PLANE" else engine
    for take in (1, 2):
        start = time.perf_counter()
        s.render.filepath = str(out / f"{engine}-{take}.png")
        bpy.ops.render.render(write_still=True)
        print("Seconds", engine, take, round(time.perf_counter() - start, 3))
bpy.ops.wm.save_as_mainfile(filepath=str(out / "Mirror.blend"))
