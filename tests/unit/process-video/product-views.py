"""Run in Blender 4.0 on Switch.blend from paint-wear.py with -- OUTPUT."""
import sys
from pathlib import Path
import bpy
from mathutils import Vector

out = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
out.mkdir(exist_ok=True, parents=True)
s = bpy.context.scene
s.render.film_transparent = True
s.render.image_settings.color_mode = "RGBA"
s.cycles.samples = 16
parts = [o for o in s.objects if o.type == "MESH"]
floor, = [o for o in parts if o.dimensions.x > 3]
floor.hide_render = True
fastener = [o for o in parts if o.location.x > .09 and o.location.y < -.05]
assert len(fastener) == 2
for view, x in (("left", -.32), ("front", 0), ("right", .32), ("repeat", .32)):
    s.camera.location = (x, -(.36 - x*x)**.5, .38)
    s.camera.rotation_euler = (Vector((0, 0, .055)) - s.camera.location).to_track_quat("-Z", "Y").to_euler()
    s.render.filepath = str(out / (view + ".png"))
    bpy.ops.render.render(write_still=True)
for o in fastener:
    o.hide_render = True
s.render.filepath = str(out / "missing.png")
bpy.ops.render.render(write_still=True)
for o in fastener:
    o.hide_render = False
for o in parts:
    o.location.z *= 1.08
    o.scale.z *= 1.08
s.render.filepath = str(out / "tall.png")
bpy.ops.render.render(write_still=True)
