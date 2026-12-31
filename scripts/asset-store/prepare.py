"""Blender 4 background triage for a single, rigid, standing GLB. Review only."""
import bpy as b
import bmesh
import sys
import json
import hashlib
from pathlib import Path
from mathutils import Vector

src, out = (Path(p).resolve() for p in sys.argv[sys.argv.index('--') + 1:])
if not b.app.background or src.suffix.lower() != '.glb' or out.exists():
    raise ValueError('Use background Blender, GLB input and a new review folder')
if any(p.lower() in ('assets','free_cc0','premium_original') for p in out.parts):
    raise ValueError('Keep review work outside shared and project assets')
b.ops.wm.read_factory_settings(use_empty=True)
b.ops.import_scene.gltf(filepath=str(src))
s=b.context.scene
meshes=[o for o in s.objects if o.type=='MESH']
if not meshes or any(o.type not in ('EMPTY','MESH') or o.animation_data or
                     (o.type=='MESH' and o.data.shape_keys) for o in s.objects):
    raise ValueError('Rigged, animated or non-mesh input needs manual preparation')
b.ops.object.select_all(action='DESELECT')
bounds=[]
for obj in meshes:
    matrix=obj.matrix_world.copy()
    obj.parent=None
    obj.data=obj.data.copy()
    obj.data.transform(matrix)
    obj.matrix_world.identity()
    bm=bmesh.new()
    bm.from_mesh(obj.data)
    count=len(bm.faces)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=0.000001)
    bmesh.ops.dissolve_degenerate(bm,edges=list(bm.edges),dist=0.000001)
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
    if not count or len(bm.faces)<count*.98:
        raise ValueError('Unexpected face loss. Inspect the source manually.')
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    bounds.extend(v.co.copy() for v in obj.data.vertices)
    obj.select_set(True)
base=Vector([(min(v[i] for v in bounds)+max(v[i] for v in bounds))/2 for i in (0,1)]+[min(v.z for v in bounds)])
for obj in meshes:
    for v in obj.data.vertices:
        v.co-=base
        if v.co.z<.0001:v.co.z=0
    obj.data.update()
b.context.view_layer.update()
out.mkdir(parents=True)
def export(name):
    b.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),use_selection=True,export_apply=True)
    graph=b.context.evaluated_depsgraph_get()
    return sum(len(o.evaluated_get(graph).data.loop_triangles) for o in meshes)
counts={'clean':export('clean')}
b.ops.wm.save_as_mainfile(filepath=str(out/'review.blend'),copy=True)
for name,ratio in [('pc-lod1',.65),('mobile-trial',.35)]:
    for obj in meshes:
        obj.modifiers.new('Review only','DECIMATE').ratio=ratio
    counts[name]=export(name)
    for obj in meshes:obj.modifiers.remove(obj.modifiers[-1])
b.ops.object.select_all(action='DESELECT')
hull=b.data.meshes.new('Collision draft')
bm=bmesh.new()
for v in bounds:bm.verts.new(v-base)
bmesh.ops.convex_hull(bm,input=list(bm.verts))
bm.to_mesh(hull)
bm.free()
proxy=b.data.objects.new('Collision draft',hull)
s.collection.objects.link(proxy)
proxy.select_set(True)
b.ops.export_scene.gltf(filepath=str(out/'collision-trial.glb'),use_selection=True)
(out/'review.json').write_text(json.dumps(dict(sourceHash=hashlib.sha256(src.read_bytes()).hexdigest(),
    triangles=counts,status='blocked',checks=['Input and source resale rights','Verify contact, real scale and normals',
    'Repaint shadows and correct PBR','Rebuild mechanical details','Inspect UVs, LOD silhouette, fitted convex pieces, performance and engine reimport','Produce approved preview']),indent=2))
