"""Checks the folder that hair_cards.py made: blender --background --factory-startup --python check_cards.py -- OUT_FOLDER [--budget 1500] [--test]"""
import argparse, json, os, struct, sys
import bpy
import numpy as np

p = argparse.ArgumentParser()
p.add_argument("folder")
p.add_argument("--budget", type=int, default=1500)
p.add_argument("--test", action="store_true", help="also break the result on purpose, and see each fault caught")
a = p.parse_args(sys.argv[sys.argv.index("--") + 1:])
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def png(name):
    """The stored numbers, top row first, with no colour conversion."""
    im = bpy.data.images.load(os.path.abspath(os.path.join(a.folder, name)))
    im.colorspace_settings.name, im.alpha_mode = "Non-Color", "CHANNEL_PACKED"
    px = np.empty(len(im.pixels), np.float32)
    im.pixels.foreach_get(px)
    return px.reshape(im.size[1], im.size[0], 4)[::-1].astype(float)


def glb(path):
    raw = open(path, "rb").read()
    n = struct.unpack("<I", raw[12:16])[0]
    doc, body = json.loads(raw[20:20 + n]), raw[28 + n:]

    def read(i):
        ac = doc["accessors"][i]
        bv = doc["bufferViews"][ac["bufferView"]]
        kind = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[ac["componentType"]]
        w = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[ac["type"]]
        return np.frombuffer(body, kind, ac["count"] * w, bv.get("byteOffset", 0) + ac.get("byteOffset", 0)).reshape(-1, w)
    pr = doc["meshes"][0]["primitives"][0]
    return dict(material=doc["materials"][0], tri=read(pr["indices"]).reshape(-1, 3).astype(int), tangent="TANGENT" in pr["attributes"],
                pos=read(pr["attributes"]["POSITION"]).astype(float), nor=read(pr["attributes"]["NORMAL"]).astype(float),
                uv=read(pr["attributes"]["TEXCOORD_0"]).astype(float))


def halve(m):
    return (m[::2, ::2] + m[1::2, ::2] + m[::2, 1::2] + m[1::2, 1::2]) / 4


def layers(g, size=256):
    """Average number of cards behind each other where there are cards, from the front (glTF: Z faces the viewer)."""
    q = g["pos"][:, :2]
    q = (q - q.min(0)) / (q.max(0) - q.min(0)).max() * (size - 2)
    n = np.zeros((size, size))
    for t in q[g["tri"]]:
        lo, hi = np.floor(t.min(0)).astype(int), np.ceil(t.max(0)).astype(int) + 1
        x, y = np.meshgrid(np.arange(lo[0], hi[0]) + 0.5, np.arange(lo[1], hi[1]) + 0.5)
        e = [(t[(k + 1) % 3][0] - t[k][0]) * (y - t[k][1]) - (t[(k + 1) % 3][1] - t[k][1]) * (x - t[k][0]) for k in range(3)]
        inside = np.all([v >= 0 for v in e], 0) | np.all([v <= 0 for v in e], 0)
        n[lo[1]:hi[1], lo[0]:hi[0]] += inside[:size - lo[1], :size - lo[0]]
    return n[n > 0].mean()


def check(g, colour, normal, data, rep):
    bad, m = [], g["material"]
    cut = m.get("alphaCutoff", 0.5)
    alpha = colour[..., 3]
    hit = alpha > cut
    if m.get("alphaMode") != "MASK":
        bad.append("not-cutout")
    if not m.get("doubleSided"):
        bad.append("one-sided")
    if "normalTexture" not in m or not g["tangent"]:
        bad.append("no-normal-map-or-tangents")
    if len(g["tri"]) > a.budget:
        bad.append("over-budget")
    if not 0.15 < hit.mean() < 0.85:
        bad.append("alpha-empty-or-solid")
    # Faces and shading normals must both point away from the head.
    c = np.array([rep["head_centre"][0], rep["head_centre"][2], -rep["head_centre"][1]])
    t = g["pos"][g["tri"]]
    face = unit(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]))
    away = unit(t.mean(1) - c)
    if ((face * away).sum(1) > -0.1).mean() < 0.9:
        bad.append("cards-face-the-head")
    if ((face * g["nor"][g["tri"]].mean(1)).sum(1) > 0).mean() < 0.95:
        bad.append("normals-against-faces")
    # The end of a card that sits on the scalp must show the root end of the texture.
    full = np.where(hit.sum(1) > 3)[0]
    row = np.interp(np.arange(len(hit)), full, (data[..., 0] * hit).sum(1)[full] / hit.sum(1)[full]) if len(full) else np.ones(len(hit))
    roots = np.array(rep["roots"])[:, [0, 2, 1]] * [1, 1, -1]
    near = np.linalg.norm(g["pos"][:, None] - roots[None], axis=-1).argmin(0)
    v = (g["uv"][near, 1] * len(row)).astype(int).clip(0, len(row) - 1)
    if np.median(row[v]) > 0.2:
        bad.append("roots-at-the-wrong-end")
    # On the edge of a strand, the normal leans away from the strand: against the slope of alpha.
    n = normal[..., :3] * 2 - 1
    if (np.abs(np.linalg.norm(n, axis=-1) - 1)[hit] > 0.1).mean() > 0.02:
        bad.append("normals-not-unit")
    down, right = np.gradient(alpha)
    edge = hit & (np.hypot(down, right) > 0.1)
    if not edge.any():
        return bad + ["no-strand-edges"], {}
    lean_x = -(n[..., 0] * right)[edge].sum() / np.abs(n[..., 0] * right)[edge].sum()
    lean_y = (n[..., 1] * down)[edge].sum() / np.abs(n[..., 1] * down)[edge].sum()
    if lean_x < 0.2:
        bad.append("red-flipped" if lean_x < -0.2 else "strands-too-thin-for-normals")
    if lean_y < 0.2:
        bad.append("green-flipped" if lean_y < -0.2 else "strands-too-thin-for-normals")
    # Small mips: does the colour stay, and how much of the hair is left?
    rgb, al, mips = colour[..., :3], alpha, []
    base = rgb[hit].mean(0)
    for k in range(1, 6):
        rgb, al = halve(rgb), halve(al)
        want, top = hit.mean(), np.sort(al.ravel())[::-1]
        fix = cut / max(top[int(want * (al.size - 1))], 1e-6)
        mips.append(dict(mip=k, left=round(float((al > cut).mean() / want), 2), scale=round(float(fix), 2)))
        if k == 4 and (rgb[al > al.mean()].mean(0) < base * 0.85).any():
            bad.append("dark-edges")
    info = dict(triangles=len(g["tri"]), layers=round(float(layers(g)), 2), kept=round(float(hit.mean()), 3), lean=[round(float(lean_x), 2), round(float(lean_y), 2)], mips=mips)
    return bad, info


g = glb(os.path.join(a.folder, "hair_cards.glb"))
col, nor, dat = png("hair_basecolor.png"), png("hair_normal_gl.png"), png("hair_root_id_alpha.png")
rep = json.load(open(os.path.join(a.folder, "report.json")))
bad, info = check(g, col, nor, dat, rep)
print("CHECK", "PASS" if not bad else "FAIL " + ", ".join(bad), json.dumps(info))
wrong = bool(bad)
if a.test:
    flip = lambda k: np.where(np.arange(4) == k, 1 - nor, nor)
    black = np.dstack([col[..., :3] * (col[..., 3:] > 0.5), col[..., 3]])
    mat = lambda **k: dict(g, material={**g["material"], **k})
    faults = {
        "not-cutout": (mat(alphaMode="BLEND"), col, nor), "one-sided": (mat(doubleSided=False), col, nor),
        "no-normal-map-or-tangents": (dict(g, tangent=False), col, nor), "over-budget": (dict(g, tri=np.tile(g["tri"], (9, 1))), col, nor),
        "alpha-empty-or-solid": (g, np.dstack([col[..., :3], np.ones(col.shape[:2])]), nor),
        "cards-face-the-head": (dict(g, tri=g["tri"][:, ::-1], nor=-g["nor"]), col, nor),
        "normals-against-faces": (dict(g, nor=-g["nor"]), col, nor),
        "roots-at-the-wrong-end": (dict(g, uv=np.c_[g["uv"][:, 0], 1 - g["uv"][:, 1]]), col, nor),
        "normals-not-unit": (g, col, np.dstack([np.where(nor > 0.0031, 1.055 * np.maximum(nor, 1e-9) ** (1 / 2.4) - 0.055, 0)[..., :3], nor[..., 3]])),
        "red-flipped": (g, col, flip(0)), "green-flipped": (g, col, flip(1)), "dark-edges": (g, black, nor)}
    for name, (gg, cc, nn) in faults.items():
        got = check(gg, cc, nn, dat, rep)[0]
        fine = name in got
        wrong |= not fine
        print("PLANTED", "caught" if fine else "MISSED", name, got)
sys.stdout.flush()
os._exit(1 if wrong else 0)
