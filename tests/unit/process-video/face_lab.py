# Tested on Blender 5.3.1:  blender -b --factory-startup --python-exit-code 1 -P face_lab.py -- OUTPUT_FOLDER
# Builds a made-up mouth patch, makes a corrective the right way, exports it and writes expected.json.
import bpy, json, math, os, sys
import numpy as np
from mathutils import Matrix, Vector

out = os.path.abspath(sys.argv[sys.argv.index('--') + 1])
os.makedirs(out, exist_ok=False)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
JAW_DEGREES, PIVOT = 25.0, Vector((0.0, 0.09, 0.02))     # metres; the face looks along -Y

# A curved patch, 100 x 120 mm, with a slit for the mouth (two rows of points at the same height)
xs = np.linspace(-0.05, 0.05, 41)
upper, lower = np.linspace(0.06, 0.0, 25), np.linspace(0.0, -0.06, 25)
points, faces, side = [], [], []
def add(x, z, part):
    points.append((x, 6.0 * x * x + 2.0 * z * z, z)); side.append(part); return len(points) - 1
top = [[add(x, z, 0) for x in xs] for z in upper]
low = [[(top[-1][i] if j == 0 and abs(x) > 0.026 else add(x, z, 1)) for i, x in enumerate(xs)] for j, z in enumerate(lower)]
for rows in (top, low):
    for a, b in zip(rows, rows[1:]):
        faces += [(a[i], b[i], b[i + 1], a[i + 1]) for i in range(len(xs) - 1)]
mesh = bpy.data.meshes.new('Face'); mesh.from_pydata(points, [], faces); mesh.update(); mesh.shade_smooth()
face = bpy.data.objects.new('Face', mesh); scene.collection.objects.link(face)
rest, side = np.array(points), np.array(side)
x, z = rest[:, 0], rest[:, 2]

def bump(cx, cz, r):
    return np.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (2 * r * r))[:, None]
jaw = np.where(side == 1, np.clip(1 - (np.abs(x) - 0.026) / 0.024, 0, 1) * np.clip(-z / 0.004 + (np.abs(x) < 0.0265), 0, 1), 0.0)

# Base shapes, stored as offsets from the rest shape
turn = Matrix.Translation(PIVOT) @ Matrix.Rotation(math.radians(JAW_DEGREES), 4, 'X') @ Matrix.Translation(-PIVOT)
turned = np.array([turn @ Vector(p) for p in points])
offsets = {
    'jawOpen': (turned - rest) * jaw[:, None],
    'mouthSmileLeft': bump(0.026, 0.0, 0.010) * np.array([0.006, 0.004, 0.009]),
    'mouthSmileRight': bump(-0.026, 0.0, 0.010) * np.array([-0.006, 0.004, 0.009]),
}
# The sculpt an artist would make with jaw and left smile both at 1: the plain sum, minus a crease
goal = rest + offsets['jawOpen'] + offsets['mouthSmileLeft'] - bump(0.024, -0.004, 0.006) * np.array([0.002, 0.001, 0.006])
# Corrective = what is wanted, minus what the active shapes already do
offsets['fix_jawOpen_mouthSmileLeft'] = goal - (rest + offsets['jawOpen'] + offsets['mouthSmileLeft'])

face.shape_key_add(name='Basis', from_mix=False)
for name, move in offsets.items():
    key = face.shape_key_add(name=name, from_mix=False)
    key.data.foreach_set('co', (rest + move).ravel()); key.value = 0.0
keys = mesh.shape_keys.key_blocks

# In Blender a driver multiplies the two sliders. It does not travel to the engine.
curve = keys['fix_jawOpen_mouthSmileLeft'].driver_add('value'); curve.driver.expression = 'a * b'
for letter, name in (('a', 'jawOpen'), ('b', 'mouthSmileLeft')):
    v = curve.driver.variables.new(); v.name = letter
    v.targets[0].id_type, v.targets[0].id = 'KEY', mesh.shape_keys
    v.targets[0].data_path = f'key_blocks["{name}"].value'

def shown(**weights):
    for k in list(keys)[1:]:
        if not k.name.startswith('fix_'): k.value = weights.get(k.name, 0.0)
    mesh.shape_keys.update_tag(); bpy.context.view_layer.update()
    evaluated = face.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    a = np.empty(len(rest) * 3); evaluated.vertices.foreach_get('co', a); return a.reshape(-1, 3)
mm = lambda a, b: float(np.linalg.norm(a - b, axis=1).max() * 1000)

error = mm(shown(jawOpen=1, mouthSmileLeft=1), goal)
print(f'LAB corrective against the sculpt: {error:.4f} mm'); assert error < 0.01
poses = [{}, {'jawOpen': 1}, {'mouthSmileLeft': 1}, {'jawOpen': 1, 'mouthSmileLeft': 1},
         {'jawOpen': .5, 'mouthSmileLeft': .5}, {'jawOpen': 1, 'mouthSmileLeft': 1, 'mouthSmileRight': 1}]
expected = []
for p in poses:                                         # glTF is Y up: (x, z, -y)
    a = shown(**p)
    expected.append({'weights': p, 'points': np.round(np.c_[a[:, 0], a[:, 2], -a[:, 1]], 7).tolist()})
shown()
json.dump(expected, open(os.path.join(out, 'expected.json'), 'w'))
def export(name, **more):
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name), export_animations=False, **{'export_morph': True, 'export_morph_normal': True, **more})
export('good.glb')

# PLANNED faults: three files that look right in Blender and arrive wrong. The checker has to refuse each one.
smile, right = keys['mouthSmileLeft'], keys['mouthSmileRight']
right.mute = True; export('bad_muted.glb'); right.mute = False
def store(key, coordinates): key.data.foreach_set('co', coordinates.ravel())
fix = keys['fix_jawOpen_mouthSmileLeft']                # measured from the smile instead of from Basis
fix.relative_key = smile; store(fix, rest + offsets['mouthSmileLeft'] + offsets[fix.name])
export('bad_relative.glb')
fix.relative_key = keys['Basis']; store(fix, rest + offsets[fix.name])
group = face.vertex_groups.new(name='left')             # one smile for both sides, masked to the left
for i, value in enumerate(np.clip(0.5 + x / 0.01, 0, 1)): group.add([i], float(value), 'REPLACE')
smile.vertex_group = 'left'; store(smile, rest + offsets['mouthSmileLeft'] + offsets['mouthSmileRight'])
export('bad_group.glb')
smile.vertex_group = ''; store(smile, rest + offsets['mouthSmileLeft'])
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, 'face_lab.blend'))
print('LAB points', len(rest), 'shapes', len(keys) - 1)
