"""Blender 4.0.1. Run with --background --factory-startup --python-exit-code 1 -P."""
import bpy
from mathutils import Vector


def trial(pin, floor):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_end = 48
    if floor:
        bpy.ops.mesh.primitive_plane_add(size=8)
        ground = bpy.context.object
        ground.modifiers.new("Ground", "COLLISION")
        ground.collision.thickness_outer = 0.01

    vertices = [((x - 5) / 10, y / 10, 1.2 - y / 100) for y in range(17) for x in range(11)]
    faces = [(i, i + 1, i + 12, i + 11) for i in range(176) if i % 11 != 10]
    mesh = bpy.data.meshes.new("Panel")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("Cape", mesh)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    cloth = obj.modifiers.new("Drape", "CLOTH")
    cloth.settings.quality = 8
    cloth.collision_settings.use_collision = True
    cloth.collision_settings.distance_min = 0.01
    cloth.collision_settings.collision_quality = 4
    cloth.collision_settings.use_self_collision = False
    if pin:
        neck = obj.vertex_groups.new(name="Neck")
        neck.add(list(range(11)), 1.0, 'REPLACE')
        cloth.settings.vertex_group_mass = neck.name
    cache = cloth.point_cache
    cache.frame_start, cache.frame_end = 1, 48
    cache.use_disk_cache = False
    with bpy.context.temp_override(point_cache=cache):
        assert 'FINISHED' in bpy.ops.ptcache.bake(bake=True)
    assert cache.is_baked

    def sample(frame):
        scene.frame_set(frame)
        result = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return [v.co.copy() for v in result.data.vertices]

    frames = [sample(i) for i in range(1, 49)]
    drift = max((v - Vector(vertices[i])).length for f in frames for i, v in enumerate(f[:11]))
    low = min(v.z for f in frames for v in f)
    hem = min(v.z for f in frames for v in f[-11:])
    replay = max((v - w).length for v, w in zip(sample(26), frames[25]))
    print(f"pin={pin} floor={floor} drift={drift:.5f} low={low:.5f} hem={hem:.5f} replay={replay:.6f}")
    assert replay < 1e-5
    return drift, low, hem


loose, _, _ = trial(False, False)
held, fall, _ = trial(True, False)
fixed, bottom, contact = trial(True, True)
assert loose > 0.5 and max(held, fixed) < 0.001
assert fall < -0.1 and bottom >= -0.001 and contact < 0.08
