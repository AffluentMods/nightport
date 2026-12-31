"""Run with blender --background --factory-startup --python-exit-code 1 --python scene.py."""
import tempfile
from pathlib import Path
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 1
scene.cycles.use_denoising = False
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.resolution_x = scene.render.resolution_y = 128
scene.render.resolution_percentage = 100
bpy.ops.object.camera_add(location=(0, 0, 10))
scene.camera = bpy.context.object
scene.camera.data.type = 'ORTHO'
scene.camera.data.ortho_scale = 8
bpy.ops.mesh.primitive_cube_add(location=(-2, 0, 0))
layer = bpy.data.collections.new('Detail')
scene.collection.children.link(layer)
bpy.ops.mesh.primitive_cube_add(location=(2, 0, 0))
obj = bpy.context.object
for old in list(obj.users_collection):
    old.objects.unlink(obj)
layer.objects.link(obj)
with tempfile.TemporaryDirectory() as tmp:
    masks = []
    for hidden in (True, False):
        layer.hide_render = hidden
        scene.render.filepath = str(Path(tmp, str(hidden) + '.png'))
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        masks.append({i for i, alpha in enumerate(image.pixels[:][3::4]) if alpha > .5})
    base, full = masks
    assert base and base == {i for i in full if i % 128 < 64}
    assert all(i % 128 >= 64 for i in full - base) and len(full) > len(base)
    print('Unchanged left silhouette, additional right silhouette', len(base), len(full))
