"""Blender 4 background only. Write new review candidates, never publish."""
import bpy as b, sys, math, json
from pathlib import Path
from mathutils import Vector
assert b.app.background
root=Path(sys.argv[sys.argv.index('--')+1])
root.mkdir(parents=True,exist_ok=False)
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.engine='CYCLES'
s.cycles.samples=5
s.cycles.use_denoising=True
s.render.resolution_x=s.render.resolution_y=256
s.render.resolution_percentage=100
s.render.film_transparent=True
s.world=b.data.worlds.new('Sky')
s.world.color=(.32,.39,.5)
def aim(o):
    o.rotation_euler=(Vector((0,0,.46))-o.location).to_track_quat('-Z','Y').to_euler()
b.ops.object.camera_add(location=(2,-4,2.5))
s.camera=b.context.object
aim(s.camera)
s.camera.data.type='ORTHO'
s.camera.data.ortho_scale=1.98
for loc,power in [((-2,-3,4),440),((1,2,2),260)]:
    b.ops.object.light_add(type='AREA',location=loc)
    light=b.context.object
    light.data.energy=power
    light.data.size=3
    aim(light)
mats=[]
for name,rgb,met in [('Basalt',(.025,.044,.065),.48),('Enamel',(.12,.29,.35),.23),('Brass',(.85,.38,.064),.61),('Ivory',(.72,.76,.68),.14),('Glass',(.014,.105,.14),.32)]:
    mat=b.data.materials.new(name)
    mat.use_nodes=True
    node=mat.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value=(*rgb,1)
    node.inputs['Metallic'].default_value=met
    node.inputs['Roughness'].default_value=.34
    mats.append(mat)
def shape(x,y,z,w,d,h,m,round=False):
    if round:b.ops.mesh.primitive_cylinder_add(vertices=32,radius=.5,depth=1)
    else:b.ops.mesh.primitive_cube_add(size=1)
    obj=b.context.object
    obj.location=(x,y,z)
    obj.dimensions=(w,d,h)
    b.ops.object.transform_apply(location=False,rotation=False,scale=True)
    obj.data.materials.append(mats[m])
    edge=obj.modifiers.new('Machined edge','BEVEL')
    edge.width=min(.018,min(w,d,h)*.17)
    edge.segments=3
    if hasattr(obj.data,'use_auto_smooth'):obj.data.use_auto_smooth=True
    obj.modifiers.new('Flat faces','WEIGHTED_NORMAL')
    return obj
names=['Field radio','Signal decoder','Relay station','Dispatch console','Weather receiver','Sonar terminal',
'Fuel drum','Pressure vessel','Water tank','Gas cylinder','Filter cartridge','Beacon tower',
'Instrument case','Parts bin','Cargo trunk','Battery bank','Tool chest','Medical kit',
'Rack shelves','Sorting rack','Parts trolley','Equipment stand','Supply shelves','Parcel rack']
for i,name in enumerate(names):
    kind,j=divmod(i,6)
    m=[1,3,2,1,0,3][j]
    shape(0,0,.04,.96,.68,.08,0)
    if kind==0:
        h=.5+.08*j
        shape(0,0,.08+h/2,1,.64,h,m)
        shape(0,-.33,h*.62+.08,.84,.036,h*.55,0)
        for k in range(1+j%3):
            shape(-.36+.32/(1+j%3)+k*.64/(1+j%3),-.36,h*.62+.08,.58/(1+j%3),.03,h*.43,4)
        for k in range(j+2):
            shape(-.36+k*.72/(j+1),-.36,.08+.15*h,.064,.064,.08,2 if k==0 else 3,True).rotation_euler.x=math.pi/2
        for x in [-.42,.42][:2-j%2]:
            shape(x,.17,.08+h+.14,.026,.026,.28,0,True)
    elif kind==1:
        w=.82-j*.075
        h=.76+j*.063
        shape(0,0,.08+h/2,w,w,h,m,True)
        for k in range(3+j%3):
            shape(0,0,.113+k*(h-.066)/(2+j%3),w+.05,w+.05,.05,0,True)
        shape(0,0,.115+h,w*.52,w*.52,.07,2,True)
        shape(0,0,.19+h,w*.35,w*.35,.08,0,True)
    elif kind==2:
        h=.44+j*.07
        shape(0,0,.08+h/2,1,.64,h,m)
        shape(0,0,.1+h,1.04,.68,.08,0)
        for x in [-.36,.36]:
            shape(x,0,.09+h/2,.09,.68,h+.065,0)
            shape(x,-.36,h,.105,.06,.17,2)
        for k in range(j+1):shape(0,-.33,.16+k*.1,.4,.025,.04,3 if m!=3 else 1)
        for x in [-.15,.15]:shape(x,0,h+.18,.042,.05,.1,2)
        shape(0,0,h+.23,.34,.052,.05,0)
    else:
        h=.77+j*.08
        for x in [-.45,.45]:
            for y in [-.29,.29]:shape(x,y,h/2,.052,.052,h,0)
        for k in range(3+j%3):
            z=.1+k*(h-.13)/(2+j%3)
            shape(0,0,z,1,.68,.05,m)
            shape(.34,-.35,z,.18,.02,.04,2)
            if j%2 and k:shape(0,.302,z-.09,.9,.03,.14,1)
    b.ops.object.select_all(action='DESELECT')
    meshes=[o for o in s.objects if o.type=='MESH']
    for obj in meshes:obj.select_set(True)
    path=root/name.lower().replace(' ','-')
    path.mkdir()
    s.render.filepath=str(path/'preview.png')
    b.ops.render.render(write_still=True)
    b.ops.export_scene.gltf(filepath=str(path/'model.glb'),use_selection=True,export_apply=True)
    b.ops.wm.save_as_mainfile(filepath=str(path/'source.blend'),copy=True)
    (path/'review.json').write_text(json.dumps(dict(name=name,source='harbor.py',index=i,externalInputs=[],status='pending rights and engine review')))
    for obj in meshes:b.data.objects.remove(obj,do_unlink=True)
