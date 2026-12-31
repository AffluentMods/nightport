"""Blender 4.0.1 background fixture. Optional -- DIRECTORY saves a packed teaching scene."""
import sys
from pathlib import Path
import bpy
import numpy as np

bpy.ops.wm.read_factory_settings(use_empty=True)
y, x = np.indices((256, 512))
local = y % 128
v = np.clip(local - 16, 0, 95)
d = abs(v - 47.5)
u = abs(x % 128 - 63.5)
gold = (0.94, 0.53, 0.12)
surface = np.zeros((256, 512, 4), dtype=np.float32)
surface[:, :, 3] = 1
rgb = surface[:, :, :3]
rgb[:] = (0.025, 0.12, 0.16)
rgb[y >= 128] = (0.28, 0.055, 0.035)
rgb[(d > 37) | (abs(d - 32) < 1)] = gold
rgb[(y < 128) & ((abs(u + d - 24) < 2) | (u + d < 10))] = gold
rgb[(y >= 128) & ((abs(np.hypot(u, d) - 22) < 2) | (np.hypot(u, d) < 8))] = gold
# Read pixels back from the Blender image, including its linear color values.
img = bpy.data.images.new('Solstice bands', width=512, height=256, float_buffer=True)
img.pixels.foreach_set(surface.ravel())
img.update()
pixels = np.empty_like(surface)
img.pixels.foreach_get(pixels.ravel())
assert np.allclose(surface, pixels)
assert np.array_equal(pixels[:, 0], pixels[:, -1])
for base in (0, 128):
    strip = pixels[base:base + 128]
    assert np.all(strip[:16] == strip[16]) and np.all(strip[112:] == strip[111])

# Box mip chain and a bilinear sample at the upper edge of the lower band.
# Tag each source row by ownership, since two bands may have identical edge colors.
owners = np.arange(256) // 128
for level in range(7):
    def leak(t):
        p = t * len(owners) - .5
        i = int(np.floor(p))
        return owners[i] * (1 - (p-i)) + owners[i+1] * (p-i)
    assert leak(.5) == .5
    assert leak(.4375) == (0 if level <= 5 else .25)
    owners = owners.reshape(-1, 2).mean(axis=1)

material = bpy.data.materials.new('Enamel')
material.use_nodes = True
nodes = material.node_tree.nodes
tex = nodes.new('ShaderNodeTexImage')
tex.image = img
tex.extension = 'REPEAT'
tex.location = (-500, 300)
material.node_tree.links.new(tex.outputs['Color'], nodes['Principled BSDF'].inputs['Base Color'])
for row, length in enumerate((4, 2, 1)):
    mesh = bpy.data.meshes.new(f'{length} m strip')
    mesh.from_pydata([(0,0,0),(length,0,0),(length,.375,0),(0,.375,0)], [], [(0,1,2,3)])
    mesh.update()
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = (-2, .5-row*.5, 0)
    mesh.materials.append(material)
    uv = mesh.uv_layers.new()
    start = (row % 2) * .5 + .0625
    for loop in mesh.loops:
        co = mesh.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (co.x / 2, start + co.y)
    coords = np.array([tuple(item.uv) for item in uv.data])
    assert np.allclose(np.ptp(coords, axis=0) * [512, 256], [length*256, 96])
    assert np.allclose([coords[:,1].min(), coords[:,1].max()], (.5625,.9375) if row == 1 else (.0625,.4375))
print('Three UV spans passed. Adjacent band at V=.4375: 0 through mip 5, 25% at mip 6.')
if '--' in sys.argv:
    out = Path(sys.argv[sys.argv.index('--')+1]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    img.filepath_raw = str(out/'Enamel.png')
    img.file_format = 'PNG'
    img.save()
    img.pack()
    bpy.ops.object.camera_add(location=(0,.2,5))
    cam = bpy.context.object
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 4.4
    scene = bpy.context.scene
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = 1320, 540
    scene.render.resolution_percentage = 100
    bpy.ops.object.light_add(type='AREA', location=(0,0,3))
    bpy.context.object.data.energy = 170
    bpy.context.object.data.size = 5
    scene.render.filepath = '//Preview.png'
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Enamel.blend'))
    bpy.ops.render.render(write_still=True)
