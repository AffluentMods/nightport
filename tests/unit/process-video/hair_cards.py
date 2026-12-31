"""Hair strands to game cards, offline. Blender 5.3:
blender --background --factory-startup --python hair_cards.py -- OUT_FOLDER
Makes a practice groom, or uses the hair Curves object named by --groom in a file you open first."""
import argparse, json, os, struct, sys
import bpy
import numpy as np

p = argparse.ArgumentParser()
p.add_argument("out")
p.add_argument("--groom", default="")
p.add_argument("--head", type=float, nargs=3, help="centre of the head in metres; guessed from the roots if left out")
p.add_argument("--cards", type=int, default=60)
p.add_argument("--segments", type=int, default=8)
p.add_argument("--strips", type=int, default=4)
p.add_argument("--cutoff", type=float, default=0.5)
p.add_argument("--size", type=int, default=1024)
p.add_argument("--radius", type=float, default=0.00025, help="strand radius in the texture, in metres")
a = p.parse_args(sys.argv[sys.argv.index("--") + 1:])
a.out = os.path.abspath(a.out)
os.makedirs(a.out, exist_ok=False)
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def practice_groom(locks=40, per_lock=50, points=24, seed=4):
    """A Curves object: long locks on a 10 cm head, made without any add-on."""
    r = np.random.default_rng(seed)
    lines = []
    for _ in range(locks):
        d = unit(np.array([r.uniform(-1, 1), r.uniform(-0.3, 1), r.uniform(0.1, 1)]))
        length, curl = r.uniform(0.2, 0.28), r.uniform(-0.006, 0.006)
        offs = r.normal(0, 0.009, (per_lock, 3))
        for o in offs:
            n = unit(d * 0.1 + o)
            x, line = n * 0.1, []
            fray, phase, own = r.normal(0, 0.0012, 3), r.uniform(0, 0.6), length * r.uniform(0.75, 1)
            for t in np.linspace(0, 1, points):
                line.append(x + fray * t + np.array([1, 0, 0]) * curl * np.sin(6 * t + phase) * t)
                v = unit(n * max(0, 0.9 - 3 * t) + np.array([0, 0.15, -1]) * min(1, 0.25 + 2 * t))
                x = x + v * own / points - o * 0.55 / points
                if np.linalg.norm(x) < 0.102:
                    x = unit(x) * 0.102
            lines.append(line)
    data = bpy.data.hair_curves.new("practice_groom")
    data.add_curves([points] * len(lines))
    data.attributes["position"].data.foreach_set("vector", np.array(lines, np.float32).ravel())
    ob = bpy.data.objects.new("practice_groom", data)
    bpy.context.collection.objects.link(ob)
    return ob


def read_strands(ob, n):
    """Every strand after its modifiers, in world space, at n evenly spaced points from root to tip."""
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    data = ev.data
    if getattr(data, "curves", None) is None or not len(data.curves):
        raise SystemExit(f"{ob.name}: no hair curves to read")
    pos = np.empty(len(data.points) * 3, np.float32)
    data.attributes["position"].data.foreach_get("vector", pos)
    m = np.array(ob.matrix_world)
    pos = pos.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
    out, skipped = [], 0
    for c in data.curves:
        q = pos[c.first_point_index:c.first_point_index + c.points_length]
        s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
        if len(q) < 2 or not np.isfinite(q).all() or s[-1] < 1e-5:
            skipped += 1
            continue
        out.append(np.stack([np.interp(np.linspace(0, s[-1], n), s, q[:, k]) for k in range(3)], 1))
    if len(out) < 2:
        raise SystemExit("fewer than two usable strands")
    return np.array(out), skipped


def group(strands, k, seed=1):
    """Strands that start, bend and end together share a card."""
    f = strands[:, [0, strands.shape[1] // 3, 2 * strands.shape[1] // 3, -1]].reshape(len(strands), -1)
    r, k = np.random.default_rng(seed), min(k, len(strands))
    c = f[[r.integers(len(f))]]
    while len(c) < k:
        d = ((f[:, None] - c[None]) ** 2).sum(-1).min(1)
        c = np.vstack([c, f[d.argmax()] if d.sum() == 0 else f[r.choice(len(f), p=d / d.sum())]])
    for _ in range(30):
        g = ((f[:, None] - c[None]) ** 2).sum(-1).argmin(1)
        c = np.array([f[g == i].mean(0) if (g == i).any() else c[i] for i in range(k)])
    return [np.where(g == i)[0] for i in range(k) if (g == i).any()]


def fit_card(s, centre):
    """Middle line, width direction, outward direction and width, at 25 points from root to tip."""
    own = np.linalg.norm(np.diff(s, axis=1), axis=2).sum(1)
    length = np.percentile(own, 95)
    t = np.linspace(0, 1, 25)
    # Each strand at the same distance from its root. A short one carries on straight, only for the middle line.
    far = t * length
    full = np.array([[np.interp(far, t * n, q[:, k]) for k in range(3)] for q, n in zip(s, own)]).transpose(0, 2, 1)
    end = unit(s[:, -1] - s[:, -3])
    full += np.maximum(far[None] - own[:, None], 0)[..., None] * end[:, None]
    mid = full.mean(0)
    along = unit(np.gradient(mid, axis=0))
    out = mid - centre
    out = unit(out - (out * along).sum(-1, keepdims=True) * along)
    side = np.cross(out, along)  # out x along, so that the front of the card faces away from the head
    off = full - mid
    half = np.percentile(np.abs((off * side).sum(-1)), 95, axis=0) + 2 * a.radius
    half = np.maximum(np.convolve(np.pad(half, 2, mode="edge"), np.ones(5) / 5, "valid"), 0.0015)
    bend = np.r_[0, np.linalg.norm(np.diff(along, axis=0), axis=1)]
    need = np.cumsum(bend / max(bend.sum(), 1e-9) + 0.6 / 24)
    at = np.interp(np.linspace(need[0], need[-1], a.segments + 1), need, np.arange(25)).round().astype(int)
    return dict(mid=mid, side=side, out=out, half=half, length=length, strands=full, own=own, stations=np.unique(at))


def tubes(lines, ids, name, radius, sides=6):
    """Strands as thin mesh tubes with root-to-tip, random and height values. Baking needs a mesh."""
    n, m = lines.shape[:2]
    d = unit(np.gradient(lines, axis=1))
    up = np.where(np.abs(d[..., 2:]) < 0.9, [0, 0, 1.0], [1.0, 0, 0])
    x = unit(np.cross(d, up))
    y = np.cross(d, x)
    w = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    taper = np.interp(np.linspace(0, 1, m), [0, 0.7, 1], [1, 0.9, 0.35])[None, :, None, None]
    v = lines[:, :, None] + radius * taper * (np.cos(w)[None, None, :, None] * x[:, :, None] + np.sin(w)[None, None, :, None] * y[:, :, None])
    i = np.arange(n * m * sides).reshape(n, m, sides)
    j = np.roll(i, -1, 2)
    f = np.stack([i[:, :-1], j[:, :-1], j[:, 1:], i[:, 1:]], -1).reshape(-1, 4)
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.reshape(-1, 3), [], f)
    me.shade_smooth()
    rnd = np.random.default_rng(9).random(int(ids.max()) + 1)
    vals = {"root": np.broadcast_to(np.linspace(0, 1, m)[None, :, None], i.shape),
            "strand_id": np.broadcast_to(rnd[ids][:, None, None], i.shape), "solid": np.ones(i.shape)}
    for k, val in vals.items():
        me.attributes.new(k, "FLOAT", "POINT").data.foreach_set("value", np.asarray(val, np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def emission(name, attribute):
    mat = bpy.data.materials.new(name)
    t = mat.node_tree
    t.nodes.clear()
    o, e, at = (t.nodes.new(k) for k in ("ShaderNodeOutputMaterial", "ShaderNodeEmission", "ShaderNodeAttribute"))
    at.attribute_name = attribute
    t.links.new(at.outputs["Fac"], e.inputs["Color"])
    t.links.new(e.outputs[0], o.inputs[0])
    return mat, at


def bake(source, target, image, kind, reach):
    for ob in bpy.context.view_layer.objects:
        ob.select_set(ob in (source, target))
    bpy.context.view_layer.objects.active = target
    node = target.active_material.node_tree.nodes["bake"]
    node.image = image
    target.active_material.node_tree.nodes.active = node
    bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=reach, max_ray_distance=2 * reach,
                        margin=0, use_clear=True, normal_space="TANGENT", normal_g="POS_Y")
    px = np.empty(a.size * a.size * 4, np.float32)
    image.pixels.foreach_get(px)
    return px.reshape(a.size, a.size, 4)[..., :3].copy()


def spread(rgb, known, steps):
    """Carry strand values into the empty gaps, so that small mips do not mix in black."""
    rgb, known = rgb.copy(), known.copy()
    for _ in range(steps):
        total, count = np.zeros_like(rgb), np.zeros(known.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            k = np.roll(known, (dy, dx), (0, 1))
            total += np.roll(rgb, (dy, dx), (0, 1)) * k[..., None]
            count += k
        new = ~known & (count > 0)
        rgb[new] = total[new] / count[new][:, None]
        known |= new
    return rgb, known


def save(name, rgb, alpha=None, colour=False):
    im = bpy.data.images.new(name, a.size, a.size, alpha=True)
    im.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    im.alpha_mode = "CHANNEL_PACKED"
    px = np.dstack([rgb, np.ones(rgb.shape[:2]) if alpha is None else alpha]).astype(np.float32)
    im.pixels.foreach_set(px.ravel())
    im.filepath_raw, im.file_format = os.path.join(a.out, name + ".png"), "PNG"
    im.save()
    return im


srgb = lambda v: np.where(v < 0.0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055).clip(0, 1)

# ---- 1. strands ----
groom = bpy.data.objects[a.groom] if a.groom else practice_groom()
if not a.groom:
    for ob in [o for o in bpy.data.objects if o.type == "MESH"]:
        bpy.data.objects.remove(ob)
strands, skipped = read_strands(groom, 25)
centre = np.array(a.head) if a.head else np.zeros(3) if not a.groom else strands[:, 0].mean(0) - [0, 0, 0.05]

# ---- 2. cards ----
cards = [fit_card(strands[g], centre) for g in group(strands, a.cards)]

# ---- 3. strips: the fullest clumps of different lengths, laid flat ----
order = sorted(cards, key=lambda c: c["length"])
picks = [max(part, key=lambda i: len(order[i]["strands"])) for part in np.array_split(np.arange(len(order)), min(a.strips, len(order)))]
strips = [order[i] for i in picks]
flat, ids, fv, fuv, ff, reach, at, sid = [], [], [], [], [], 0.0, 0.0, 0
gap = 8 / a.size
for k, c in enumerate(strips):
    off = c["strands"] - c["mid"]
    wide = c["half"].mean()
    x = (off * c["side"]).sum(-1) / c["half"] * wide
    h = (off * c["out"]).sum(-1)
    y = np.linspace(0, -c["length"], 25)
    lines = np.stack([x + at + wide, np.broadcast_to(y, x.shape), h], -1)
    # Cut every strand at its own length, and leave out the few that would run off the side.
    share = np.minimum(c["own"] / c["length"], 0.995)
    lines = np.array([[np.interp(np.linspace(0, e, 25), np.linspace(0, 1, 25), q[:, k]) for k in range(3)] for q, e in zip(lines, share)]).transpose(0, 2, 1)
    lines = lines[(np.abs(lines[..., 0] - at - wide) < wide * 0.98).all(1)]
    flat.append(lines)
    ids.append(np.arange(len(lines)) + sid)
    sid += len(lines)
    reach = max(reach, np.abs(h).max() + 4 * a.radius)
    n = len(fv)
    fv += [(at, -c["length"], 0), (at + 2 * wide, -c["length"], 0), (at + 2 * wide, 0, 0), (at, 0, 0)]
    c["u"] = (k / len(strips) + gap, (k + 1) / len(strips) - gap)
    fuv += [(c["u"][0], gap), (c["u"][1], gap), (c["u"][1], 1 - gap), (c["u"][0], 1 - gap)]
    ff.append((n, n + 1, n + 2, n + 3))
    at += 2 * wide + 0.02
source = tubes(np.concatenate(flat), np.concatenate(ids), "strands_flat", a.radius)
me = bpy.data.meshes.new("strips")
me.from_pydata(fv, [], ff)
uv = me.uv_layers.new(name="UVMap")
for poly in me.polygons:
    for li, vi in zip(poly.loop_indices, poly.vertices):
        uv.data[li].uv = fuv[vi]
target = bpy.data.objects.new("strips", me)
bpy.context.collection.objects.link(target)
tm = bpy.data.materials.new("bake_target")
tm.node_tree.nodes.new("ShaderNodeTexImage").name = "bake"
me.materials.append(tm)

# ---- 4. bake ----
sc = bpy.context.scene
sc.render.engine, sc.cycles.device, sc.cycles.samples = "CYCLES", "CPU", 32
sc.cycles.use_denoising = False
raw = bpy.data.images.new("raw", a.size, a.size, alpha=True, float_buffer=True)
raw.colorspace_settings.name = "Non-Color"
mat, attr = emission("strand_values", "solid")
source.data.materials.append(mat)
got = {}
for k in ("solid", "root", "strand_id"):
    attr.attribute_name = k
    got[k] = bake(source, target, raw, "EMIT", reach)[..., 0]
normal = bake(source, target, raw, "NORMAL", reach)
alpha = got["solid"].clip(0, 1)
hit = alpha > 0.5
cover = np.maximum(alpha, 1e-3)[..., None]
length = np.linalg.norm(normal * 2 - 1, axis=-1)
ok = hit & (np.abs(length - 1) < 0.25)
normal, filled = spread(normal, ok, 24)
n = normal * 2 - 1
n[~filled] = [0, 0, 1]
normal = unit(n) * 0.5 + 0.5
root, idv = got["root"] / cover[..., 0], got["strand_id"] / cover[..., 0]
data, known = spread(np.dstack([root, idv, alpha]).clip(0, 1), hit, 24)
data[..., 2] = alpha
data[~known, :2] = 0.5
tone = 0.55 + 0.45 * data[..., 0] ** 0.8
colour = np.array([0.36, 0.22, 0.12]) * (tone * (0.8 + 0.4 * data[..., 1]))[..., None]
im_c = save("hair_basecolor", srgb(colour), alpha, colour=True)
im_n = save("hair_normal_gl", normal)
save("hair_root_id_alpha", data)

# ---- 5. card mesh ----
V, UV, F, N = [], [], [], []
for c in cards:
    s = min(strips, key=lambda t: abs(t["length"] / t["half"].mean() - c["length"] / c["half"].mean()))
    b = len(V)
    for i, q in enumerate(c["stations"]):
        v = 1 - gap - (1 - 2 * gap) * q / 24
        V += [c["mid"][q] - c["side"][q] * c["half"][q], c["mid"][q] + c["side"][q] * c["half"][q]]
        UV += [(s["u"][0], v), (s["u"][1], v)]
        for way in (-1, 1):  # light the hair as one round shape, not as sixty flat planes
            N.append(unit(c["out"][q] + unit(c["mid"][q] - centre) * 0.5 + c["side"][q] * way * 0.35))
        if i:
            j = b + 2 * i
            F += [(j - 2, j, j + 1), (j - 2, j + 1, j - 1)]
me = bpy.data.meshes.new("hair_cards")
me.from_pydata([tuple(v) for v in V], [], F)
me.shade_smooth()
me.normals_split_custom_set_from_vertices([tuple(n) for n in N])
uv = me.uv_layers.new(name="UVMap")
uv.data.foreach_set("uv", np.array(UV, np.float32)[[l.vertex_index for l in me.loops]].ravel())
hair = bpy.data.objects.new("hair_cards", me)
bpy.context.collection.objects.link(hair)
hm = bpy.data.materials.new("hair")
t = hm.node_tree
bsdf = t.nodes["Principled BSDF"]
bsdf.inputs["Roughness"].default_value = 0.45
ic, im, nm, cut = (t.nodes.new(k) for k in ("ShaderNodeTexImage", "ShaderNodeTexImage", "ShaderNodeNormalMap", "ShaderNodeMath"))
ic.image, im.image = im_c, im_n
cut.operation, cut.inputs[1].default_value = "GREATER_THAN", a.cutoff
t.links.new(ic.outputs["Color"], bsdf.inputs["Base Color"])
t.links.new(ic.outputs["Alpha"], cut.inputs[0])
t.links.new(cut.outputs[0], bsdf.inputs["Alpha"])
t.links.new(im.outputs["Color"], nm.inputs["Color"])
t.links.new(nm.outputs[0], bsdf.inputs["Normal"])
hm.use_backface_culling = False
me.materials.append(hm)

# ---- 6. export and look at the file that a game would get ----
for ob in bpy.context.view_layer.objects:
    ob.select_set(ob == hair)
bpy.context.view_layer.objects.active = hair
glb = os.path.join(a.out, "hair_cards.glb")
bpy.ops.export_scene.gltf(filepath=glb, use_selection=True, export_tangents=True)
with open(glb, "rb") as fh:
    fh.read(12)
    size, _k = struct.unpack("<II", fh.read(8))
    doc = json.loads(fh.read(size))

# ---- 7. outline: strands against cards, from three sides ----
sc.render.resolution_x = sc.render.resolution_y = 384
sc.render.film_transparent, sc.cycles.samples = True, 16
sc.view_settings.view_transform = "Standard"
sc.cycles.transparent_max_bounces = 64
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
bpy.context.collection.objects.link(cam)
cam.data.type, cam.data.ortho_scale, sc.camera = "ORTHO", 0.5, cam
full = tubes(strands, np.arange(len(strands)), "strands_real", a.radius)
full.data.materials.append(mat)
mid = strands.reshape(-1, 3).mean(0)
sides = {"front": ((0, -1, 0), (np.pi / 2, 0, 0)), "side": ((1, 0, 0), (np.pi / 2, 0, np.pi / 2)), "back": ((0, 1, 0), (np.pi / 2, 0, np.pi))}


def shot(ob, name):
    for o in sc.objects:
        o.hide_render = o not in (ob, cam)
    f = os.path.join(a.out, name + ".png")
    sc.render.filepath = f
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(f)
    px = np.empty(384 * 384 * 4, np.float32)
    im.pixels.foreach_get(px)
    return px.reshape(384, 384, 4)[..., 3]


views = {}
for k, (d, r) in sides.items():
    cam.location, cam.rotation_euler = mid + np.array(d) * 2, r
    x, y = shot(full, f"strands_{k}") , shot(hair, f"cards_{k}")
    mx, my = x > 0.25, y > 0.25
    views[k] = dict(overlap=round(float((mx & my).sum() / (mx | my).sum()), 3), area=round(float(my.sum() / mx.sum()), 3))

m0 = doc["materials"][0]
prim = doc["meshes"][0]["primitives"][0]
report = dict(blender=bpy.app.version_string, strands=len(strands), skipped=skipped, cards=len(cards),
              triangles=doc["accessors"][prim["indices"]]["count"] // 3, vertices=doc["accessors"][prim["attributes"]["POSITION"]]["count"],
              attributes=sorted(prim["attributes"]), alpha_mode=m0.get("alphaMode", "OPAQUE"), cutoff=m0.get("alphaCutoff"),
              head_centre=[float(v) for v in centre], roots=[c["mid"][0].round(5).tolist() for c in cards],
              double_sided=m0.get("doubleSided", False), normal_map="normalTexture" in m0,
              alpha_mean=round(float(alpha.mean()), 3), views=views)
np.savez_compressed(os.path.join(a.out, "maps.npz"), alpha=alpha, normal=normal, data=data, hit=hit,
                    strips=np.array([c["u"] for c in strips]))
json.dump(report, open(os.path.join(a.out, "report.json"), "w"), indent=1)
print("REPORT", json.dumps(report))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(a.out, "hair_cards.blend"))
