"""Blender 4.0 background, factory startup, -- OUTPUT. Units in metres."""
import sys
from pathlib import Path
import bpy
from mathutils import Vector

out = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = "CYCLES"
s.cycles.samples = 32
s.cycles.use_denoising = True
s.render.resolution_x, s.render.resolution_y = 720, 540
s.render.resolution_percentage = 100
s.world = bpy.data.worlds.new("Studio")
s.world.color = (.18, .18, .18)


def material(name, color, metal=0, rough=.42):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    return m


def part(mat, pos, size, radius, round_part=False):
    if round_part:
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, location=pos)
    else:
        bpy.ops.mesh.primitive_cube_add(location=pos)
    ob = bpy.context.object
    ob.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    ob.data.materials.append(mat)
    bevel = ob.modifiers.new("Machined radius", "BEVEL")
    bevel.width, bevel.segments = radius, 6
    ob.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return ob


dark = material("Gasket", (.009, .014, .018))
steel = material("Steel", (.55, .57, .59), 1, .27)
paint = material("Marine enamel", (.012, .14, .16))
part(dark, (0, 0, -.01), (4, 4, .02), .001)
part(paint, (0, 0, .04), (.24, .16, .08), .005)
part(dark, (0, 0, .082), (.115, .115, .006), .002, True)
part(steel, (0, 0, .089), (.104, .104, .012), .002, True)
part(dark, (0, 0, .095), (.088, .088, .005), .001, True)
part(material("Stop", (.62, .048, .008)), (0, 0, .105), (.079, .079, .022), .006, True)
for x in (-.099, .099):
    for y in (-.059, .059):
        part(steel, (x, y, .081), (.014, .014, .004), .001, True)
        part(dark, (x, y, .083), (.009, .002, .0003), .0001)

for loc, size, watts in [((-.24, -.2, .42), .32, 6), ((.3, .19, .25), .22, 4)]:
    bpy.ops.object.light_add(type="AREA", location=loc)
    light = bpy.context.object
    light.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    light.data.energy, light.data.size = watts, size
bpy.ops.object.camera_add(location=(.26, -.52, .365))
s.camera = bpy.context.object
s.camera.rotation_euler = (Vector((0, 0, .055)) - s.camera.location).to_track_quat("-Z", "Y").to_euler()
s.camera.data.lens = 70

tree = paint.node_tree


def node(kind, x, y, *args):
    n = tree.nodes.new("ShaderNode" + kind)
    n.location = (x, y)
    for port, a in zip(n.inputs, args):
        if isinstance(a, bpy.types.NodeSocket):
            tree.links.new(a, port)
        else:
            port.default_value = a
    return n


def op(name, x, y, a, b):
    m = node("Math", x, y, a, b)
    m.operation = name
    return m.outputs[0]


coord = node("TexCoord", -1650, 0)
x, y, z = node("SeparateXYZ", -1440, 100, coord.outputs["Generated"]).outputs
front = op("LESS_THAN", -1230, 280, y, .052)
top = op("GREATER_THAN", -1230, 40, z, .92)
lip = op("MULTIPLY", -1020, 180, front, top)
distance = op("ABSOLUTE", -1020, -100, op("SUBTRACT", -1230, -210, x, .42), 0)
zone = op("LESS_THAN", -810, -100, distance, .26)
contact = op("MULTIPLY", -600, 180, lip, zone)
noise = node("TexNoise", -1010, -400, coord.outputs["Object"])
noise.inputs["Scale"].default_value = 145
noise.inputs["Detail"].default_value = 4
chips = op("GREATER_THAN", -610, -220, noise.outputs["Fac"], .52)
wear = op("MULTIPLY", -390, 170, contact, chips)
p = tree.nodes.get("Principled BSDF")
p.location = (-100, 0)
mix = node("MixShader", 320, 100, lip, p.outputs[0], node("BsdfPrincipled", -100, -720).outputs[0])
bare = mix.inputs[2].links[0].from_node
for key in ("Base Color", "Metallic", "Roughness"):
    bare.inputs[key].default_value = steel.node_tree.nodes.get("Principled BSDF").inputs[key].default_value
output = tree.nodes.get("Material Output")
output.location = (550, 100)
tree.links.new(mix.outputs[0], output.inputs[0])
for label, mask in [("stripe", lip), ("contact", wear)]:
    tree.links.new(mask, mix.inputs[0])
    s.render.filepath = str(out / (label + ".png"))
    bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=str(out / "Switch.blend"))
