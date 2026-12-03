"""Football Dynasty – Spielermodelle bauen.

Aufruf (bpy-Modul oder Blender):
  python scripts/blender/build_players.py
  blender -b -P scripts/blender/build_players.py

Eingabe:  assets/mixamo/Jog_Forward.fbx (Mixamo-Skelett)
Ausgabe:  apps/web/public/models/players.glb   (8 Staturen mit Skelett, 4 Köpfe, Frisuren, Bärte)
          apps/web/public/models/players.json  (Regionsgrenzen, Gelenke, Kataloge)
          assets/blender/players.blend         (editierbare Quelle mit Vorschau-Materialien)
"""
import sys, os, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector
from fdlib import *
from fd_body import BUILDS, HEADS, variant_joints, apply_joints, landmarks, build_body, build_head, weight_body
from fd_hair import HAIR, BEARDS, build_hair, build_beard

OUT_WEB = os.environ.get('FD_OUT_WEB', os.path.join(REPO, 'apps', 'web', 'public', 'models'))
OUT_BLEND = os.environ.get('FD_OUT_BLEND', os.path.join(REPO, 'assets', 'blender'))


def gl(v):
    """Blender (Z oben, vorn -Y) -> glTF (Y oben, vorn +Z)."""
    return [round(v[0], 5), round(v[2], 5), round(-v[1], 5)]


def face_uv(obj, o):
    """Frontalprojektion für die Gesichtstextur; Rückseite an den Rand."""
    me = obj.data
    uv = me.uv_layers.new(name='face')
    me.uv_layers.active = uv
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index]
            p = v.co - o
            u = 0.5 + p.x / 0.17
            w = (p.z + 0.035) / 0.19
            if v.normal.y > 0.25:
                u = 1.0 if p.x > 0 else 0.0
            uv.data[li].uv = (min(1, max(0, u)), min(1, max(0, w)))


def coll(name):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(c)
    return c


def move_to(obj, c):
    for uc in list(obj.users_collection):
        uc.objects.unlink(obj)
    c.objects.link(obj)


def main():
    t0 = time.time()
    clear_scene()
    base, meshes = import_fbx('Jog_Forward')
    for m in meshes:
        bpy.data.objects.remove(m)
    base.animation_data_clear()
    base.data.pose_position = 'REST'
    J0 = joints(base)
    head_o = J0['Head'][0]
    meta = dict(version=1, headJoint=gl(head_o), builds=[], heads=[], hair=[], beards=[])

    cb, ch, chr_, cbe = coll('Staturen'), coll('Koepfe'), coll('Frisuren'), coll('Baerte')
    mat_body = flat_mat('fd_body', (0.8, 0.8, 0.8))
    mat_head = flat_mat('fd_head', (0.8, 0.6, 0.5))
    mat_hair = flat_mat('fd_hair', (0.15, 0.1, 0.06))

    for b in BUILDS:
        rig = base.copy()
        rig.data = base.data.copy()
        rig.name = 'rig_%d' % b['id']
        rig.data.name = 'rig_%d' % b['id']
        link(rig, cb)
        NJ = variant_joints(J0, b)
        apply_joints(rig, NJ)
        J = joints(rig)
        body, L = build_body(J, b, name='body_%d' % b['id'])
        move_to(body, cb)
        weight_body(body, rig)
        body.data.materials.append(mat_body)
        rig.data.pose_position = 'POSE'
        meta['builds'].append(dict(
            id=b['id'], name=b['name'],
            hipJoint=round(J['LeftUpLeg'][0].z, 5),
            hips=gl(J['Hips'][0]),
            head=gl(J['Head'][0]),
            tris=tri_count(body),
            regions=dict(
                soleTop=round(L['soleTop'], 4), bootTop=round(L['bootTop'], 4), sockTop=round(L['sockTop'], 4),
                sockBand=round(L['sockBand'], 4), shortsHem=round(L['shortsHem'], 4), waist=round(L['waist'], 4),
                collar=round(L['collar'], 4), sleeve=round(L['sleeve'], 4), wrist=round(L['wrist'], 4),
                shoulderX=round(L['shoulderX'], 4), shoulderY=round(J['LeftArm'][0].z, 4)),
        ))
        print('build', b['name'], tri_count(body), round(time.time() - t0, 1))
    bpy.data.objects.remove(base)

    for hs in HEADS:
        h = build_head(J0, hs, 'head_%d' % hs['id'])
        face_uv(h, head_o)
        h.data.materials.append(mat_head)
        move_to(h, ch)
        meta['heads'].append(dict(id=hs['id'], name=hs['name'], tris=tri_count(h)))
    for hr in HAIR:
        h = build_hair(hr['id'], head_o, 'hair_%d' % hr['id'])
        meta['hair'].append(dict(id=hr['id'], name=hr['name'], scalp=hr['scalp'], mesh=h is not None,
                                 tris=tri_count(h) if h else 0))
        if h:
            h.data.materials.append(mat_hair)
            move_to(h, chr_)
    for bd in BEARDS:
        has = False
        for hs in HEADS:
            h = build_beard(bd['id'], hs, head_o, 'beard_%d_%d' % (bd['id'], hs['id']))
            if h:
                has = True
                h.data.materials.append(mat_hair)
                move_to(h, cbe)
        meta['beards'].append(dict(id=bd['id'], name=bd['name'], stubble=bd['stubble'], mesh=has))
    print('teile fertig', round(time.time() - t0, 1))

    # ---- Export
    os.makedirs(OUT_WEB, exist_ok=True)
    os.makedirs(OUT_BLEND, exist_ok=True)
    for o in bpy.context.view_layer.objects:
        o.select_set(o.type in ('MESH', 'ARMATURE'))
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT_WEB, 'players.glb'), export_format='GLB', use_selection=True,
        export_skins=True, export_animations=False, export_morph=False, export_yup=True,
        export_apply=False, export_texcoords=True, export_normals=True, export_materials='PLACEHOLDER',
        export_extras=False, export_def_bones=True)
    with open(os.path.join(OUT_WEB, 'players.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_BLEND, 'players.blend'), compress=True)
    print('fertig', round(time.time() - t0, 1), 's')


if __name__ == '__main__':
    main()
