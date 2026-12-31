# Runs the Python of the guides inside Blender on made-up meshes. check-blender.mjs starts it, once for each version:
#   blender --background --factory-startup --python-exit-code 1 --python blender-cases.py -- <folder with the code> <guide> <slow>
import bpy, json, math, os, sys
from mathutils import Matrix, Vector

folder, name, scratch = sys.argv[sys.argv.index("--") + 1:]
NEW = bpy.app.version >= (4, 1, 0)


def code(guide):
    scope = {"__name__": "guide"}
    with open(os.path.join(folder, guide + ".py"), encoding="utf-8") as f:
        exec(compile(f.read(), guide, "exec"), scope)
    return scope


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add(name, points, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.update()
    return obj


def ball(name="ball", parts=48, rings=24, size=1.0):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=parts, ring_count=rings, radius=size)
    obj = bpy.context.object
    obj.name = name
    return obj


def refuses(what, f, *args, **more):
    try:
        f(*args, **more)
    except ValueError as e:
        assert what in str(e), f"{e} doesn't say {what}"
        return
    raise AssertionError(f"was not refused: {what}")


CORNERS = [(x, y, z) for x in (0, 1) for y in (0, 1) for z in (0, 1)]
SIDES = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]


def cleanup():
    g = code("cleanup-in-a-fixed-order")
    points, faces = [], []
    for side in SIDES:  # six loose sides, as many exporters write a cube
        faces.append(tuple(range(len(points), len(points) + 4)))
        points += [CORNERS[i] for i in side]
    faces[2] = tuple(reversed(faces[2]))
    obj = add("crate", points + [(5, 5, 5)], faces)
    obj.scale = (-1, 1, 1)
    obj.location = (3, 0, 0)
    bpy.context.view_layer.update()
    kept = obj.data.name
    before, after = g["clean"](obj, 0.001)
    assert (before["points"], before["loose"], before["open"]) == (25, 1, 24), before
    assert (after["points"], after["faces"]) == (8, 6), after
    assert [after[k] for k in ("loose", "open", "crowded", "empty", "turned")] == [0] * 5, after
    bpy.context.view_layer.update()
    assert obj.matrix_world.determinant() > 0 and obj.location.x == 3
    assert all((p.normal.dot(p.center - Vector((-0.5, 0.5, 0.5)))) > 0 for p in obj.data.polygons), "faces look inwards"
    again = g["clean"](obj, 0.001)
    assert again[0] == again[1]
    assert len(bpy.data.meshes[kept].vertices) == 25, "the way back is gone"
    fine = ball()
    was = fine.data
    refuses("too large", g["clean"], fine, 0.019 * 1, 0.0)
    assert fine.data == was
    for bad in (0, -1, float("nan"), 1.0):
        refuses("join", g["clean"], fine, bad)
    lamp = bpy.data.objects.new("lamp", bpy.data.lights.new("lamp", "POINT"))
    refuses("no faces", g["clean"], lamp, 0.001)
    fine.shape_key_add(name="Basis")
    refuses("shape keys", g["clean"], fine, 0.001)
    return {"before": before["points"], "after": after["points"]}


def shading():
    shade = code("hard-edges-and-vertex-count")["shade"]
    obj = add("crate", CORNERS, SIDES)
    mod = shade(obj, 30)
    assert mod.keep_sharp and mod.mode == "FACE_AREA"
    seen = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    if not NEW:
        seen.calc_normals_split()
    normals = [tuple(round(v, 3) for v in (seen.corner_normals[l.index].vector if NEW else l.normal)) for l in seen.loops]
    assert len({(l.vertex_index, n) for l, n in zip(seen.loops, normals)}) == 24, "the edges aren't hard"
    round_one = ball()
    shade(round_one, 60)
    seen = round_one.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    if not NEW:
        seen.calc_normals_split()
    corners = {
        (l.vertex_index, tuple(round(v, 2) for v in (seen.corner_normals[l.index].vector if NEW else l.normal)))
        for l in seen.loops
    }
    assert len(corners) < 1.05 * len(seen.vertices), "a smooth ball was split"
    if NEW:
        assert not hasattr(obj.data, "use_auto_smooth"), "the guide says it is gone"
    for bad in (0, 180, float("nan")):
        refuses("angle", shade, obj, bad)
    return {"corners": 24}


def fewer():
    g = code("fewer-faces-with-a-measured-error")
    obj = ball(parts=96, rings=48)
    full = len(obj.data.polygons)
    ratio, faces, error = g["fewest"](obj, 0.01)
    assert 0 < error <= 0.01 and ratio < 1 and faces < full * 2, (ratio, faces, error)
    loose = ball("other", parts=96, rings=48)
    more = g["fewest"](loose, 0.05)
    assert more[0] < ratio, "a wider limit has to allow fewer"
    tight = ball("third", parts=16, rings=8)
    assert g["fewest"](tight, 1e-7)[0] == 1.0
    # A horn that vanishes is noticed from the full to the small one only.
    plate = ([Vector(p) for p in ((0, 0, 0), (9, 0, 0), (9, 9, 0), (0, 9, 0))], [(0, 1, 2, 3)])
    horn = (plate[0] + [Vector((4, 4, 2)), Vector((5, 4, 0)), Vector((4, 5, 0))], [(0, 1, 2, 3), (4, 5, 6)])
    assert abs(g["farthest"](horn, plate) - 2) < 1e-6 and abs(g["farthest"](plate, horn) - 2) < 1e-6
    for bad in (0, -1, float("nan"), float("inf")):
        refuses("limit", g["fewest"], obj, bad)
    refuses("not a mesh", g["fewest"], bpy.data.objects.new("e", None), 0.01)
    return {"ratio": ratio, "error": round(error, 5)}


def collision():
    hull = code("collision-shapes-beside-the-model")["hull"]
    # An L from two boxes, turned and moved.
    points = [(0, 0, 0), (2, 0, 0), (2, 1, 0), (1, 1, 0), (1, 2, 0), (0, 2, 0)]
    solid = points + [(x, y, 1) for x, y, _ in points]
    sides = [(i, (i + 1) % 6, (i + 1) % 6 + 6, i + 6) for i in range(6)]
    obj = add("Corner", solid, sides + [tuple(reversed(range(6))), tuple(range(6, 12))])
    obj.matrix_world = Matrix.Translation((4, 5, 6)) @ Matrix.Rotation(0.5, 4, "Z")
    made = hull(obj, "UCX_Corner_00")
    assert made.name == "UCX_Corner_00" and made.matrix_world == obj.matrix_world
    mesh = made.data
    assert len(mesh.vertices) == 10, len(mesh.vertices)
    for p in mesh.polygons:
        assert all((v.co - p.center).dot(p.normal) < 1e-5 for v in mesh.vertices), "not convex, or inside out"
    volume = sum((mesh.vertices[p.vertices[0]].co.dot(p.normal)) * p.area for p in mesh.polygons) / 3
    assert abs(volume - 3.5) < 1e-4, volume
    refuses("is taken", hull, obj, "UCX_Corner_00")
    return {"volume": round(volume, 3)}


def weights():
    g = code("skin-weights-ready-for-the-engine")
    rig = bpy.data.objects.new("Rig", bpy.data.armatures.new("Rig"))
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for i, name in enumerate(["root", "a", "b", "c", "d", "e", "control"]):
        bone = rig.data.edit_bones.new(name)
        bone.head, bone.tail = (0, 0, i), (0, 0, i + 1)
        bone.use_deform = name != "control"
        if i:
            bone.parent = rig.data.edit_bones["root"]
    bpy.ops.object.mode_set(mode="OBJECT")
    body = add("Body", CORNERS, SIDES)
    refuses("no armature", g["settle_weights"], body)
    body.modifiers.new("Armature", "ARMATURE").object = rig
    refuses("no vertex group", g["settle_weights"], body)
    for i, name in enumerate(["a", "b", "c", "d", "e", "control"]):
        group = body.vertex_groups.new(name=name)
        group.add(list(range(6)), [0.4, 0.3, 0.2, 0.06, 0.04, 1.0][i], "REPLACE")
    body.vertex_groups["a"].add([6], 0.5, "REPLACE")
    body.vertex_groups["a"].lock_weight = True
    refuses("locked", g["settle_weights"], body)
    body.vertex_groups["a"].lock_weight = False
    out = g["settle_weights"](body)
    assert (out["capped"], out["rescaled"], out["alone"]) == (6, 7, [7]), out
    assert abs(out["lost"] - 0.04) < 1e-6
    deform = {v.index for v in body.vertex_groups if v.name != "control"}
    for v in list(body.data.vertices)[:7]:
        own = [x.weight for x in v.groups if x.group in deform]
        assert len(own) <= 4 and abs(sum(own) - 1) < 1e-5, own
    assert any(x.weight == 1.0 for x in body.data.vertices[0].groups), "the control group was touched"
    again = g["settle_weights"](body)
    assert (again["capped"], again["rescaled"]) == (0, 0), again
    refuses("8 bones", g["settle_weights"], body, 3)
    refuses("crumb", g["settle_weights"], body, 4, float("nan"))
    assert g["skeleton_problems"](rig) == []
    rig.scale = (100, 100, 100)
    rig.data.bones["root"].use_deform = False
    found = g["skeleton_problems"](rig)
    assert len(found) == 7 and "5 roots" in found[0] and "scaled" in found[-1], found
    return {"lost": round(out["lost"], 3)}


def turntable():
    g = code("turntable-pictures-compared")
    refuses("no mesh", g["stage"], [])
    head = ball("head", 24, 12)
    ear = ball("ear", 12, 6, 0.2)
    ear.location = (1.1, 0, 0.3)
    bpy.context.view_layer.update()
    both = [head, ear]
    frame = g["stage"](both, size=128, seed=1)
    refuses("a frame", g["stage"], both, (0, 0, 0, float("nan")))
    for run, seed in (("a", 1), ("b", 2), ("c", 3), ("d", 4)):
        bpy.context.scene.cycles.seed = seed
        os.makedirs(f"{scratch}/{run}")
        g["turn"](frame, f"{scratch}/{run}")
    ear.hide_render = True
    os.makedirs(f"{scratch}/no-ear")
    g["turn"](frame, f"{scratch}/no-ear")
    ear.hide_render = False
    for o in both:
        o.scale = (1.1, 1.1, 1.1)
    os.makedirs(f"{scratch}/larger")
    g["turn"](frame, f"{scratch}/larger")
    for run in ("a", "b", "c", "d", "no-ear", "larger"):  # raw bytes, so that node needs no PNG reader
        out = bytearray()
        for i in range(8):
            image = bpy.data.images.load(f"{scratch}/{run}/side_{i}.png")
            image.colorspace_settings.name = "Non-Color"
            pixels = list(image.pixels)
            for y in reversed(range(128)):
                for x in range(128):
                    at = (y * 128 + x) * 4
                    out += bytes(min(255, max(0, round(v * 255))) for v in pixels[at:at + 3])
        with open(f"{scratch}/{run}.rgb", "wb") as f:
            f.write(out)
    return {"width": round(frame[3], 3)}


def lights():
    """What the guide on real units says about the exporter."""
    for kind in ("POINT", "SPOT", "SUN", "AREA"):
        data = bpy.data.lights.new(kind, kind)
        data.energy = 2.0
        bpy.context.scene.collection.objects.link(bpy.data.objects.new(kind, data))
    bpy.ops.export_scene.gltf(filepath=f"{scratch}/lights.gltf", export_format="GLTF_SEPARATE", export_lights=True)
    with open(f"{scratch}/lights.gltf", encoding="utf-8") as f:
        made = json.load(f)["extensions"]["KHR_lights_punctual"]["lights"]
    return {"lights": {l["type"]: l["intensity"] for l in made}}


def colours():
    """The chart of the guide on colours, rendered as patches that only glow."""
    with open(f"{folder}/chart.json", encoding="utf-8") as f:
        chart = json.load(f)
    scene = bpy.context.scene
    for i, colour in enumerate(chart):
        patch = add(f"p{i}", [(i, 0, 0), (i + 1, 0, 0), (i + 1, 1, 0), (i, 1, 0)], [(0, 1, 2, 3)])
        material = bpy.data.materials.new(f"m{i}")
        material.use_nodes = True
        tree = material.node_tree
        tree.nodes.clear()
        glow = tree.nodes.new("ShaderNodeEmission")
        strongest = max(colour)
        glow.inputs[0].default_value = (*(v / strongest for v in colour), 1)
        glow.inputs[1].default_value = strongest
        tree.links.new(glow.outputs[0], tree.nodes.new("ShaderNodeOutputMaterial").inputs[0])
        patch.data.materials.append(material)
    camera = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
    camera.data.type, camera.data.ortho_scale = "ORTHO", len(chart)
    camera.location = (len(chart) / 2, 0.5, 5)
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine, scene.cycles.device, scene.cycles.samples = "CYCLES", "CPU", 4
    scene.render.resolution_x, scene.render.resolution_y = len(chart) * 16, 16
    scene.render.image_settings.file_format = "PNG"
    out = {}
    for name, view in (("standard", "Standard"), ("neutral", "Khronos PBR Neutral")):
        try:
            scene.view_settings.view_transform = view
        except TypeError:
            out[name] = None
            continue
        scene.render.filepath = f"{scratch}/{name}.png"
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        image.colorspace_settings.name = "Non-Color"
        pixels, width = list(image.pixels), image.size[0]
        out[name] = [[round(v * 255) for v in pixels[(8 * width + i * 16 + 8) * 4:][:3]] for i in range(len(chart))]
    return out


CASES = {
    "cleanup-in-a-fixed-order": cleanup,
    "hard-edges-and-vertex-count": shading,
    "fewer-faces-with-a-measured-error": fewer,
    "collision-shapes-beside-the-model": collision,
    "skin-weights-ready-for-the-engine": weights,
    "turntable-pictures-compared": turntable,
    "lights": lights,
    "colours": colours,
}
fresh()
print("CASE-DONE " + json.dumps(CASES[name]()), flush=True)
