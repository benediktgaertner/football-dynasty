"""Football Dynasty – gemeinsame Blender-Helfer (bpy, headless oder in Blender).

Wird von build_players.py und build_anims.py benutzt.
Koordinaten: Blender-Welt in Metern, Z oben, Spieler schaut nach -Y (Mixamo-Ruhepose).
"""
import bpy, bmesh, math, os
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
MIXAMO = os.environ.get('FD_MIXAMO_DIR', os.path.join(REPO, 'assets', 'mixamo'))
PFX = 'mixamorig:'


def clear_scene():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.actions,
                 bpy.data.materials, bpy.data.images, bpy.data.cameras, bpy.data.lights,
                 bpy.data.collections):
        for x in list(coll):
            coll.remove(x)


def import_fbx(name):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=os.path.join(MIXAMO, name + '.fbx'), automatic_bone_orientation=False)
    new = [o for o in bpy.data.objects if o not in before]
    arm = [o for o in new if o.type == 'ARMATURE'][0]
    return arm, [o for o in new if o.type == 'MESH']


def joints(arm):
    """Ruhepose-Gelenke in Weltkoordinaten: name -> (head, tail)."""
    mw = arm.matrix_world
    return {b.name[len(PFX):]: (mw @ b.head_local, mw @ b.tail_local) for b in arm.data.bones}


def link(obj, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj)
    return obj


def mesh_obj(name, bm, coll=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me), coll)


# ---------------------------------------------------------------- Primitive
def _frame(axis):
    axis = axis.normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0))
    u = axis.cross(ref).normalized()
    v = axis.cross(u).normalized()
    return u, v


def capsule(bm, a, b, ra, rb, seg=20, rings=6, ell=(1.0, 1.0), up=None):
    """Konischer Kapselkörper von a nach b (Radien ra/rb), Querschnitt elliptisch (ell)."""
    a, b = Vector(a), Vector(b)
    axis = (b - a)
    L = axis.length
    d = axis.normalized()
    if up is not None:
        v = Vector(up)
        u = d.cross(v).normalized()
        v = u.cross(d).normalized()
    else:
        u, v = _frame(d)
    rows = []
    # Halbkugel bei a, Zylinder, Halbkugel bei b
    prof = []
    for i in range(rings, 0, -1):
        t = (i / rings) * (math.pi / 2)
        prof.append((-ra * math.sin(t) * 0.9, ra * math.cos(t)))
    for i in range(0, 9):
        s = i / 8
        prof.append((s * L, ra + (rb - ra) * s))
    for i in range(1, rings + 1):
        t = (i / rings) * (math.pi / 2)
        prof.append((L + rb * math.sin(t) * 0.9, rb * math.cos(t)))
    verts = []
    for (x, r) in prof:
        ring = []
        for j in range(seg):
            ang = 2 * math.pi * j / seg
            p = a + d * x + u * (math.cos(ang) * r * ell[0]) + v * (math.sin(ang) * r * ell[1])
            ring.append(bm.verts.new(p))
        verts.append(ring)
    for i in range(len(verts) - 1):
        for j in range(seg):
            bm.faces.new((verts[i][j], verts[i][(j + 1) % seg], verts[i + 1][(j + 1) % seg], verts[i + 1][j]))
    bm.faces.new(list(reversed(verts[0])))
    bm.faces.new(verts[-1])


def loft(bm, rings, seg=28, power=2.0, cx=0.0):
    """Geschlossener Körper aus horizontalen (Super-)Ellipsen: rings = [(z, rx, ry, cy), ...] von unten nach oben."""
    vs = []
    for (z, rx, ry, cy) in rings:
        ring = []
        for j in range(seg):
            a = 2 * math.pi * j / seg
            c, s_ = math.cos(a), math.sin(a)
            k = (abs(c) ** power + abs(s_) ** power) ** (-1.0 / power)
            ring.append(bm.verts.new((cx + rx * c * k, cy + ry * s_ * k, z)))
        vs.append(ring)
    for i in range(len(vs) - 1):
        for j in range(seg):
            bm.faces.new((vs[i][j], vs[i][(j + 1) % seg], vs[i + 1][(j + 1) % seg], vs[i + 1][j]))
    bm.faces.new(list(reversed(vs[0])))
    bm.faces.new(vs[-1])


def ellipsoid(bm, c, r, rot=(0, 0, 0), seg=24, rings=14):
    m = Matrix.Translation(Vector(c)) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') \
        @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((r[0], r[1], r[2], 1))
    res = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bmesh.ops.transform(bm, matrix=m, verts=res['verts'])


def remesh_union(obj, voxel=0.008, smooth_iter=6, smooth_fac=0.6, ratio=None, target_tris=None):
    """Vereinigt überlappende Teile per Voxel-Remesh, glättet und dezimiert."""
    md = obj.modifiers.new('rm', 'REMESH')
    md.mode = 'VOXEL'
    md.voxel_size = voxel
    md.adaptivity = 0.0
    sm = obj.modifiers.new('sm', 'LAPLACIANSMOOTH')
    sm.iterations = smooth_iter
    sm.lambda_factor = smooth_fac
    sm.use_volume_preserve = True
    apply_mods(obj)
    if target_tris:
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        ratio = min(1.0, target_tris / max(1, tris))
    if ratio and ratio < 1.0:
        dm = obj.modifiers.new('dec', 'DECIMATE')
        dm.ratio = ratio
        dm.use_collapse_triangulate = True
        apply_mods(obj)
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.validate(clean_customdata=False)
    return obj


def apply_mods(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    bpy.data.meshes.remove(old)


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def select_only(objs, active=None):
    vl = bpy.context.view_layer
    vl.update()
    for o in vl.objects:
        if o is not None:
            o.select_set(False)
    for o in objs:
        if o is None:
            raise RuntimeError('select_only: None-Objekt')
        o.select_set(True)
    vl.objects.active = active or objs[0]


# ---------------------------------------------------------------- Rendern (Kontrolle)
def setup_render(res=(400, 400), samples=12, bg=(0.55, 0.6, 0.66)):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = samples
    sc.cycles.device = 'CPU'
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.film_transparent = False
    w = sc.world or bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    n = w.node_tree.nodes.get('Background')
    n.inputs[0].default_value = (*bg, 1)
    n.inputs[1].default_value = 0.8
    if 'fd_sun' not in bpy.data.objects:
        l = bpy.data.lights.new('fd_sun', 'SUN')
        l.energy = 3.5
        link(bpy.data.objects.new('fd_sun', l)).rotation_euler = (0.75, 0.15, 0.6)


def camera(loc, target, ortho=None, lens=50):
    sc = bpy.context.scene
    c = bpy.data.cameras.get('fd_cam') or bpy.data.cameras.new('fd_cam')
    o = bpy.data.objects.get('fd_cam') or link(bpy.data.objects.new('fd_cam', c))
    if ortho:
        c.type = 'ORTHO'
        c.ortho_scale = ortho
    else:
        c.type = 'PERSP'
        c.lens = lens
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = o


def render(path):
    bpy.context.scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)


def flat_mat(name, rgb, rough=0.6):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1)
    p.inputs['Roughness'].default_value = rough
    return m
