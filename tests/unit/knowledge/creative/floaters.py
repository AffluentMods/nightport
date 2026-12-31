"""Cycles projection controls for Blender 4.0.1. Optional -- DIRECTORY saves the maps and scene."""
from pathlib import Path
import sys
import bpy
import numpy as np

bpy.ops.wm.read_factory_settings(use_empty=True)
out = Path(sys.argv[sys.argv.index('--')+1]).resolve() if '--' in sys.argv else None
if out:
    out.mkdir(parents=True, exist_ok=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 1
size = 256


def mesh(name, vertices, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


def plate(name, z):
    ob = mesh(name, [(x,y,z) for x,y in [(-1,-1),(1,-1),(1,1),(-1,1)]], [(0,1,2),(0,2,3)])
    uv = ob.data.uv_layers.new()
    for loop in ob.data.loops:
        x,y,_ = ob.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = ((x+1)/2,(y+1)/2)
    return ob


def boss(name,x,y,z,r):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=r, location=(x,y,z))
    ob = bpy.context.object
    ob.name = name
    ob.scale.z = .035/r
    for poly in ob.data.polygons:
        poly.use_smooth = True


for part,z,height in [('Panel',0,.25),('Latch',.10,.20)]:
    target = plate(part+'_low',z)
    plate(part+'_high',z+.005)
    cage = target.copy()
    cage.data = target.data.copy()
    cage.name = part+'_cage'
    scene.collection.objects.link(cage)
    for point in cage.data.vertices:
        point.co.z += height
    cage.display_type = 'WIRE'
    mat = bpy.data.materials.new(part)
    mat.use_nodes = True
    target.data.materials.append(mat)
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    node.name = 'Target'
    node.location = (-600,300)
    mat.node_tree.nodes.active = node

for i,(x,y) in enumerate([(-.76,-.76),(.76,-.76),(.76,.76),(-.76,.76)]):
    boss('Panel_float_'+str(i),x,y,.05,.11)
boss('Latch_float_center',0,0,.15,.23)


# Validate the exact inventory before deliberately breaking the selection in controls.
expected = {part+suffix for part in ('Panel','Latch') for suffix in ('_low','_high','_cage')}
expected.update('Panel_float_'+str(i) for i in range(4))
expected.add('Latch_float_center')
actual = {ob.name for ob in scene.objects if ob.type == 'MESH'}
assert actual == expected, actual ^ expected


def bake(part, label, omit=False, foreign=False):
    objects = scene.objects
    low,high,cage = [objects[part+suffix] for suffix in ('_low','_high','_cage')]
    assert [tuple(p.vertices) for p in low.data.polygons] == [tuple(p.vertices) for p in cage.data.polygons]
    sources = [high]
    if not omit:
        sources.extend(ob for ob in objects if ob.name.startswith(part+'_float_'))
    if foreign:
        sources.append(objects['Latch_float_center'])
    bpy.ops.object.select_all(action='DESELECT')
    for ob in sources+[low]:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = low
    img = bpy.data.images.new(label,width=size,height=size,alpha=False,is_data=True)
    tree = low.active_material.node_tree
    tree.nodes.active = tree.nodes['Target']
    tree.nodes.active.image = img
    result = bpy.ops.object.bake(type='NORMAL',normal_space='TANGENT',use_selected_to_active=True,
                                 use_cage=True,cage_object=cage.name,margin=0,use_clear=True)
    assert 'FINISHED' in result
    pixels = np.empty((size,size,4),np.float32)
    img.pixels.foreach_get(pixels.ravel())
    if out:
        img.filepath_raw = str(out/(label+'.png'))
        img.file_format = 'PNG'
        img.save()
        img.pack()
    # Ignore the outermost texels. A flat +Z normal must be present in the quiet area.
    assert np.allclose(pixels[100,50,:3],[.5,.5,1],atol=.012)
    bent = np.max(np.abs(pixels[:,:,:2]-.5),axis=2) > .045
    counts = [int(bent[y-18:y+18,x-18:x+18].sum()) for x,y in [(31,31),(225,31),(31,225),(225,225),(128,128)]]
    print(label,counts)
    return counts


missing = bake('Panel','Missing',omit=True)
spill = bake('Panel','Spill',foreign=True)
panel = bake('Panel','Panel')
latch = bake('Latch','Latch')
assert missing == [0]*5
assert min(panel[:4]) > 200 and panel[4] == 0
assert spill[4] > 100 and latch[4] > 100 and latch[:4] == [0]*4
if out:
    for ob in scene.objects:
        ob.location.x += 1.08 if ob.name.startswith('Latch_') else -1.08
        ob.hide_set(not ob.name.endswith('_low'))
        ob.hide_render = not ob.name.endswith('_low')
    for part in ['Panel','Latch']:
        tree = scene.objects[part+'_low'].active_material.node_tree
        normal = tree.nodes.new('ShaderNodeNormalMap')
        normal.location = (-260,300)
        tree.links.new(tree.nodes['Target'].outputs['Color'], normal.inputs['Color'])
        tree.links.new(normal.outputs['Normal'],tree.nodes['Principled BSDF'].inputs['Normal'])
    bpy.ops.object.camera_add(location=(0,0,6))
    scene.camera = bpy.context.object
    scene.camera.data.type = 'ORTHO'
    scene.camera.data.ortho_scale = 4.5
    bpy.ops.object.light_add(type='SUN',rotation=(.6,-.95,0))
    bpy.context.object.data.energy = 4
    scene.render.resolution_x,scene.render.resolution_y = 1080,540
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 8
    scene.render.filepath = '//Preview.png'
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Projection.blend'))
    bpy.ops.render.render(write_still=True)
