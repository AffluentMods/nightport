"""Blender background fixture. Pass -- DIRECTORY to export the teaching assets."""
import bpy
import numpy as np
import sys
from pathlib import Path

bpy.ops.wm.read_factory_settings(use_empty=True)
out = Path(sys.argv[sys.argv.index('--') + 1]).resolve() if '--' in sys.argv else None
if out:
    out.mkdir(parents=True, exist_ok=True)


def paint(index, height):
    y, x = np.indices((height, 224))
    x, y = x - 111.5, y - height/2 + .5
    tile = np.ones((height, 224, 4), dtype=np.float32)
    rgb = tile[:, :, :3]
    rgb[:] = [(0.014, .057, .11), (.017, .20, .185), (.54, .092, .026)][index]
    gold = (1, .66, .21)
    dist = np.minimum(111.5-abs(x), height/2-.5-abs(y))
    rgb[(dist < 3) | (dist == 8)] = gold
    rgb[(x < -91) & (y > height/2-20)] = gold
    if index == 0:
        r = np.hypot(x,y)
        a = np.arctan2(y,x)
        rgb[(abs(r-86)<1.5) | ((r>72) & (r<80) & (np.cos(32*a)>.65))] = gold
        rgb[(abs(x)+abs(y)<53) & (abs(x)+abs(y)>49)] = gold
        rgb[abs(x)+abs(y)*.23 < 16] = gold
        rgb[abs(y)+abs(x)*.23 < 16] = gold
        rgb[r < 10] = (.8,.16,.025)
    elif index == 1:
        for offset in [-18,0,18]:
            rgb[(abs(y-offset-6*np.sin(x*.12)) < 2.6) & (abs(x)<80)] = gold
    else:
        for offset in [-57,0,57]:
            rgb[abs(abs(x-offset)+abs(y)-24)<3] = gold
        rgb[np.hypot(x,y)<9] = gold
    return tile


def image(name, pixels):
    h,w = pixels.shape[:2]
    img = bpy.data.images.new(name,width=w,height=h,float_buffer=True)
    img.pixels.foreach_set(pixels.ravel())
    img.update()
    if out and name != "Harbor":
        img.filepath_raw = str(out/(name+'.png'))
        img.file_format = 'PNG'
        img.save()
    return img


def remap(uv, rect):
    if not np.all((uv >= 0) & (uv <= 1)):
        raise ValueError('Tiled source UV')
    return (rect[:2] + uv * rect[2:]) / [512,256]


try:
    remap(np.array([1.1,.3]), np.array([16,16,224,224]))
except ValueError:
    pass
else:
    raise AssertionError('Tiled input accepted')

atlas = np.zeros((256,512,4), dtype=np.float32)
owners = np.full((256,512), -1)
tiles = []
rects = []
names = ['Compass','Tide','Ember']
# Two shelves in the right column, one tall cell in the left.
for i,(x,y,h) in enumerate([(16,16,224),(272,16,96),(272,144,96)]):
    tile = paint(i,h)
    tiles.append(tile)
    if out:
        image(names[i],tile)
    rects.append(np.array([x,y,224,h]))
    region = np.s_[y-16:y+h+16,x-16:x+240]
    assert (owners[region] == -1).all()
    owners[region] = i
    atlas[region] = np.pad(tile, ((16,16),(16,16),(0,0)), mode='edge')
assert (owners >= 0).all()
img = image('Harbor', atlas)
pixels = np.empty_like(atlas)
img.pixels.foreach_get(pixels.ravel())
assert np.array_equal(pixels, atlas)
mat = bpy.data.materials.new('Harbor')
mat.use_nodes = True
tree = mat.node_tree
tex = tree.nodes.new('ShaderNodeTexImage')
tex.location = (-510,300)
tex.image = img
tex.extension = 'EXTEND'
tree.links.new(tex.outputs['Color'],tree.nodes['Principled BSDF'].inputs['Base Color'])

for i,rect in enumerate(rects):
    x,y,w,h = rect
    mesh = bpy.data.meshes.new(names[i])
    mesh.from_pydata([(0,0,0),(w,0,0),(w,h,0),(0,h,0)],[],[(0,1,2,3)])
    mesh.update()
    ob = bpy.data.objects.new(names[i], mesh)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = (int(x)-256,int(y)-128,0)
    mesh.materials.append(mat)
    src = mesh.uv_layers.new(name='Local')
    dest = mesh.uv_layers.new(name='Atlas')
    src = mesh.uv_layers['Local']
    for j,uv in enumerate([(0,0),(1,0),(1,1),(0,1)]):
        src.data[j].uv = uv
        dest.data[j].uv = remap(np.array(src.data[j].uv),rect)
    dest.active_render = True
    mesh.uv_layers.active = dest
    a,b,c,d = [np.array(pt.uv) for pt in dest.data]
    assert np.allclose(c,b+d-a)
    yy,xx = np.indices((h,w))
    mapped = a+(b-a)*((xx+.5)/w)[...,None]+(d-a)*((yy+.5)/h)[...,None]
    centers = mapped*[512,256]-.5
    assert np.allclose(centers,np.stack((xx+x,yy+y),axis=-1))
    assert np.array_equal(pixels[yy+y,xx+x],tiles[i])
    assert np.array_equal(pixels[y-1,x-1],tiles[i][0,0])
assert np.allclose(remap(np.array([.25,.75]),rects[2]),[.640625,.84375])

# Measure foreign area at the lower left corner of Ember with a binary mask.
mask = (owners==2).astype(float)
for level in range(7):
    u,v = remap(np.zeros(2),rects[2])*mask.shape[::-1]-.5
    ix,iy = int(u),int(v)
    f,g = u-ix,v-iy
    own = np.array([1-g,g]) @ mask[iy:iy+2,ix:ix+2] @ np.array([1-f,f])
    assert own == (1 if level<=5 else .5625)
    mask = mask.reshape(mask.shape[0]//2,2,mask.shape[1]//2,2).mean(axis=(1,3))
print('PASS: 3 patches, 93,184 centers, mip 6 corner leakage 43.75 percent')
if out:
    img.filepath_raw = str(out/"Harbor.png")
    img.file_format = "PNG"
    img.save()
    img.pack()
    bpy.ops.object.camera_add(location=(0,0,500))
    cam = bpy.context.object
    cam.data.type='ORTHO'
    cam.data.ortho_scale=540
    scene=bpy.context.scene
    scene.camera=cam
    scene.render.resolution_x,scene.render.resolution_y=1080,540
    scene.render.resolution_percentage=100
    bpy.ops.object.light_add(type='SUN',location=(0,0,300))
    bpy.context.object.data.energy=3
    scene.render.filepath='//Preview.png'
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Harbor.blend'))
    bpy.ops.render.render(write_still=True)
