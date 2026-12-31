"""Blender 4.0. Pass -- OUTPUT to keep the editable Geometry Nodes exercise."""
import sys
from pathlib import Path
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_grid_add(x_subdivisions=20, y_subdivisions=20, size=40)
obj = bpy.context.object
g = bpy.data.node_groups.new("Forest corridor", "GeometryNodeTree")
obj.modifiers.new("Forest", "NODES").node_group = g
for direction in ("INPUT", "OUTPUT"):
    g.interface.new_socket(name="Geometry", in_out=direction, socket_type="NodeSocketGeometry")


def node(kind, x, y, **args):
    n = g.nodes.new(kind)
    n.location = (x, y)
    for key, value in args.items():
        setattr(n, key, value)
    return n


link = g.links.new
src = node("NodeGroupInput", -850, 200)
points = node("GeometryNodeDistributePointsOnFaces", -600, 200, distribute_method="POISSON")
link(src.outputs[0], points.inputs["Mesh"])
points.inputs["Distance Min"].default_value = 2
points.inputs["Density Max"].default_value = 2
points.inputs["Seed"].default_value = 17
pos = node("GeometryNodeInputPosition", -1000, -280)
xyz = node("ShaderNodeSeparateXYZ", -800, -280)
offset = node("ShaderNodeMath", -600, -280, operation="SUBTRACT", label="Path centre X")
absolute = node("ShaderNodeMath", -400, -280, operation="ABSOLUTE")
inside = node("ShaderNodeMath", -200, -280, operation="LESS_THAN", label="Half width + crown")
inside.inputs[1].default_value = 2.5
for left, right in zip((pos, xyz, offset, absolute), (xyz, offset, absolute, inside)):
    link(left.outputs[0], right.inputs[0])
delete = node("GeometryNodeDeleteGeometry", 0, 200, domain="POINT")
link(points.outputs["Points"], delete.inputs["Geometry"])
link(inside.outputs[0], delete.inputs["Selection"])
vertices = node("GeometryNodePointsToVertices", 200, 200)
link(delete.outputs[0], vertices.inputs[0])
result = node("NodeGroupOutput", 800, 200)
link(vertices.outputs[0], result.inputs[0])


def read(center):
    offset.inputs[1].default_value = center
    bpy.context.view_layer.update()
    mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    trees = {k.value: tuple(v.co) for k, v in zip(mesh.attributes["id"].data, mesh.vertices)}
    assert len(trees) == len(mesh.vertices) > 80
    assert all(abs(p[0] - center) >= 2.5 for p in trees.values())
    return trees


first, second = read(0), read(3)
common = first.keys() & second.keys()
assert first.keys() != second.keys() and len(common) > 50
assert all(first[k] == second[k] for k in common)
print("Counts and unchanged shared positions", len(first), len(second), len(common))
bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=1, depth=5)
tree = bpy.context.object
for v in tree.data.vertices:
    v.co.z += 2.5
tree.hide_render = True
tree.hide_set(True)
info = node("GeometryNodeObjectInfo", 200, -280)
info.inputs["Object"].default_value = tree
instances = node("GeometryNodeInstanceOnPoints", 500, 200)
link(vertices.outputs[0], instances.inputs["Points"])
link(info.outputs["Geometry"], instances.inputs["Instance"])
link(instances.outputs[0], result.inputs[0])
# Vary height and crown radius together. Keep the widest crown at one metre.
stable = node("GeometryNodeInputID", -190, -600)
index = node("GeometryNodeInputIndex", -190, -740)
random = node("FunctionNodeRandomValue", 20, -550, data_type="FLOAT")
for port in random.inputs:
    if port.enabled and port.name in ("Min", "Max", "Seed"):
        port.default_value = {"Min": .65, "Max": 1., "Seed": 29}[port.name]
link(next(p for p in random.outputs if p.enabled), instances.inputs["Scale"])


def scales(center, expected):
    offset.inputs[1].default_value = center
    bpy.context.view_layer.update()
    sizes = {}
    for item in bpy.context.evaluated_depsgraph_get().object_instances:
        if item.is_instance:
            matrix = item.matrix_world
            sizes[tuple(matrix.translation)] = matrix.to_scale().x
    assert set(sizes) == set(expected.values())
    assert .6499 <= min(sizes.values()) < .75 < .95 < max(sizes.values()) <= 1.0001
    return sizes


for driver in (index, stable):
    link(driver.outputs[0], random.inputs["ID"])
    before, after = scales(0, first), scales(3, second)
    retained = sum(before[first[k]] == after[second[k]] for k in common)
    print(driver.name, retained, "of", len(common), "unchanged scales")
    if driver == stable:
        assert retained == len(common)
    else:
        assert retained < len(common)
g.nodes.remove(index)
out = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.save_as_mainfile(filepath=str(out / "Forest.blend"))
