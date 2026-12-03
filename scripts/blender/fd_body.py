"""Prozeduraler Fußballer-Körper auf dem Mixamo-Skelett (Football Dynasty).

Ein Körper = vereinigte Volumen (Voxel-Remesh), geglättet, dezimiert und per
Bone-Heat auf das Skelett gewichtet. Kopf, Haare und Bärte sind eigene starre
Teile im Kopfknochen-Raum, damit sie zur Laufzeit frei kombinierbar sind.
"""
import bpy, bmesh, math
from mathutils import Vector, Matrix
from fdlib import *

# Statur-Varianten: Längen- und Umfangsfaktoren
BUILDS = [
    # name,        leg,  torso, shoulder, arm,  hip,  girth, chest, thigh, belly
    dict(id=0, name='athletisch', leg=1.00, torso=1.00, shoulder=1.00, arm=1.00, hip=1.00, girth=1.00, chest=1.00, thigh=1.00, belly=1.00),
    dict(id=1, name='schlaksig', leg=1.07, torso=1.02, shoulder=0.95, arm=1.05, hip=0.95, girth=0.88, chest=0.90, thigh=0.88, belly=0.92),
    dict(id=2, name='kompakt', leg=0.92, torso=0.96, shoulder=1.04, arm=0.95, hip=1.05, girth=1.08, chest=1.06, thigh=1.12, belly=1.04),
    dict(id=3, name='hüne', leg=1.05, torso=1.06, shoulder=1.10, arm=1.04, hip=1.04, girth=1.10, chest=1.14, thigh=1.08, belly=1.03),
    dict(id=4, name='wendig', leg=0.95, torso=0.94, shoulder=0.94, arm=0.95, hip=0.96, girth=0.92, chest=0.92, thigh=0.95, belly=0.94),
    dict(id=5, name='kraftpaket', leg=0.98, torso=1.00, shoulder=1.08, arm=1.00, hip=1.02, girth=1.06, chest=1.16, thigh=1.14, belly=0.98),
    dict(id=6, name='kräftig', leg=0.97, torso=1.02, shoulder=1.04, arm=0.99, hip=1.08, girth=1.14, chest=1.10, thigh=1.10, belly=1.16),
    dict(id=7, name='lang', leg=1.04, torso=1.08, shoulder=1.00, arm=1.06, hip=0.98, girth=0.95, chest=0.97, thigh=0.95, belly=0.96),
]

ANKLE_KEEP = True


def variant_joints(J, b):
    """Neue Gelenkpositionen (Welt) für eine Statur. Füße bleiben am Boden, Kopf bleibt gleich groß."""
    N = {k: [Vector(h), Vector(t)] for k, (h, t) in J.items()}
    ankle_z = J['LeftFoot'][0].z
    hipj_z = J['LeftUpLeg'][0].z
    new_hipj_z = ankle_z + (hipj_z - ankle_z) * b['leg']
    dz = new_hipj_z - hipj_z
    hips_z0 = J['Hips'][0].z

    def leg(p):
        if p.z > ankle_z + 1e-4:
            return Vector((p.x * b['hip'], p.y, ankle_z + (p.z - ankle_z) * b['leg']))
        return Vector((p.x * b['hip'], p.y, p.z))

    def torso(p):
        z = hips_z0 + dz + (p.z - hips_z0) * b['torso']
        return Vector((p.x, p.y, z))

    sh_x0 = J['LeftArm'][0].x
    for k in N:
        for i in range(2):
            p = Vector(J[k][i])
            if 'Leg' in k or 'Foot' in k or 'Toe' in k:
                N[k][i] = leg(p)
            elif k in ('Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'):
                N[k][i] = torso(p)
            elif k in ('Head', 'HeadTop_End'):
                base_old = J['Head'][0]
                base_new = torso(base_old)
                N[k][i] = p + (base_new - base_old)
            else:  # Schulter, Arm, Hand, Finger
                side = 1 if p.x > 0 else -1
                q = torso(p)
                if 'Shoulder' in k and i == 0:
                    N[k][i] = q
                    continue
                ax = abs(p.x)
                if ax <= sh_x0 + 1e-4:
                    nx = ax * b['shoulder']
                else:
                    seg_len = ax - sh_x0
                    wrist0 = J['LeftHand'][0].x
                    if ax <= wrist0 + 1e-4:
                        nx = sh_x0 * b['shoulder'] + seg_len * b['arm']
                    else:
                        nx = sh_x0 * b['shoulder'] + (wrist0 - sh_x0) * b['arm'] + (ax - wrist0)
                N[k][i] = Vector((side * nx, q.y, q.z))
    return {k: (v[0], v[1]) for k, v in N.items()}


def apply_joints(arm, NJ):
    """Setzt die Ruhepose-Gelenke des Skeletts (Richtung/Roll bleiben erhalten)."""
    select_only([arm])
    bpy.ops.object.mode_set(mode='EDIT')
    inv = arm.matrix_world.inverted()
    eb = arm.data.edit_bones
    # Roll erhalten: vorher merken
    rolls = {b.name: b.roll for b in eb}
    for b in eb:
        k = b.name[len(PFX):]
        h, t = NJ[k]
        b.use_connect = False
        b.head = inv @ h
        b.tail = inv @ t
    for b in eb:
        b.roll = rolls[b.name]
    bpy.ops.object.mode_set(mode='OBJECT')


def landmarks(J):
    """Regionsgrenzen (Welt, Blender-Z oben) für Shader und Vorschau."""
    hipj = J['LeftUpLeg'][0]
    knee = J['LeftLeg'][0]
    ankle = J['LeftFoot'][0]
    sh = J['LeftArm'][0]
    elb = J['LeftForeArm'][0]
    wri = J['LeftHand'][0]
    neck = J['Neck'][0]
    return dict(
        shortsHem=knee.z + 0.47 * (hipj.z - knee.z),
        sockTop=knee.z - 0.075,
        sockBand=knee.z - 0.12,
        bootTop=ankle.z + 0.035,
        soleTop=0.014,
        waist=hipj.z - 0.005,
        sleeve=sh.x + 0.45 * (elb.x - sh.x),
        wrist=wri.x - 0.012,
        collar=neck.z - 0.025,
        shoulderX=sh.x,
        hipJ=hipj.z,
        knee=knee.z,
        ankle=ankle.z,
        elbow=elb.x,
    )


def build_body(J, b, name='body'):
    """Körper ohne Kopf: Rumpf, Hals, Arme, Hände, Beine, Schuhe."""
    g, ch, th, be = b['girth'], b['chest'], b['thigh'], b['belly']
    L = landmarks(J)
    hips = J['Hips'][0]
    sp = J['Spine'][0]
    sp1 = J['Spine1'][0]
    sp2 = J['Spine2'][0]
    nk = J['Neck'][0]
    hd = J['Head'][0]
    sw = abs(J['LeftArm'][0].x)       # Schultergelenk x
    shz = J['LeftArm'][0].z
    bm = bmesh.new()
    # --- Rumpf als Loft (glatte Hemdform), Höhen relativ zu Hüftgelenk und Schulter
    hz = J['LeftUpLeg'][0].z
    tz = shz - hz
    def T(f):
        return hz + tz * f
    rings = [
        (hz - 0.085, 0.120 * g, 0.090 * g, 0.012),
        (hz - 0.03, 0.158 * g, 0.112 * g, 0.018),
        (T(0.10), 0.163 * g, 0.112 * g, 0.012),
        (T(0.22), 0.150 * g * be, 0.104 * g * be, 0.004 - 0.008 * (be - 1)),
        (T(0.36), 0.142 * g * be, 0.102 * g * be, 0.000 - 0.01 * (be - 1)),
        (T(0.52), 0.150 * ch, 0.108 * ch, 0.000),
        (T(0.68), 0.163 * ch, 0.116 * ch, 0.006),
        (T(0.82), 0.172 * ch, 0.118 * ch, 0.014),
        (T(0.95), 0.168 * ch, 0.104 * ch, 0.026),
        (T(1.04), 0.135 * ch, 0.086 * ch, 0.032),
        (T(1.11), 0.085 * ch, 0.070, 0.032),
        (T(1.15), 0.060, 0.058, 0.03),
    ]
    loft(bm, rings, seg=32, power=2.3)
    for s in (-1, 1):
        ellipsoid(bm, (s * 0.066 * g, 0.048 * g, hz - 0.035), (0.078 * g, 0.07 * g, 0.085))          # Gesäß
        ellipsoid(bm, (s * 0.07 * ch, -0.052 * ch, T(0.74)), (0.07 * ch, 0.05 * ch, 0.06))           # Brust
    # Hals
    capsule(bm, (0, 0.03, nk.z - 0.06), (0, 0.025, hd.z + 0.03), 0.060 * g, 0.054 * g, seg=18)
    # --- Arme (T-Pose entlang X)
    for s in (-1, 1):
        a0 = J['LeftArm' if s > 0 else 'RightArm'][0]
        e0 = J['LeftForeArm' if s > 0 else 'RightForeArm'][0]
        w0 = J['LeftHand' if s > 0 else 'RightHand'][0]
        ellipsoid(bm, (s * (sw + 0.008), a0.y - 0.005, a0.z + 0.005), (0.072 * ch, 0.062 * ch, 0.064 * ch))  # Deltoid
        capsule(bm, a0, e0, 0.050 * g, 0.041 * g, ell=(1.0, 1.08), up=(0, 0, 1))
        ellipsoid(bm, (s * (sw + (e0.x * s - sw) * 0.5), a0.y - 0.01, a0.z - 0.004), (0.10, 0.044 * g, 0.046 * g))  # Bizeps
        capsule(bm, e0, w0, 0.043 * g, 0.028, ell=(1.12, 0.92), up=(0, 0, 1))
        ellipsoid(bm, (s * (e0.x * s + 0.07), e0.y, e0.z + 0.002), (0.085, 0.046 * g, 0.042 * g))          # Unterarmmuskel
        # Ärmel: Konus mit Saum
        sl = L['sleeve']
        capsule(bm, (s * (sw - 0.01), a0.y, a0.z), (s * sl, a0.y, a0.z), 0.066 * max(g, ch), 0.058 * g, seg=20)
    # --- Beine
    for s in (-1, 1):
        side = 'Left' if s > 0 else 'Right'
        h0 = J[side + 'UpLeg'][0]
        k0 = J[side + 'Leg'][0]
        a0 = J[side + 'Foot'][0]
        capsule(bm, h0 + Vector((s * 0.004, 0, 0.02)), k0, 0.092 * th, 0.056 * g, ell=(1.0, 1.05))
        ellipsoid(bm, (h0.x + s * 0.006, h0.y - 0.028, k0.z + (h0.z - k0.z) * 0.42), (0.068 * th, 0.06 * th, 0.15))  # Quadrizeps
        ellipsoid(bm, (k0.x, k0.y - 0.005, k0.z), (0.054 * g, 0.056 * g, 0.06))                       # Knie
        capsule(bm, k0, a0 + Vector((0, 0, 0.02)), 0.052 * g, 0.034, ell=(1.0, 1.05))
        ellipsoid(bm, (k0.x, k0.y + 0.028, k0.z - (k0.z - a0.z) * 0.3), (0.05 * th, 0.052 * th, 0.12))      # Wade
        ellipsoid(bm, (k0.x, k0.y - 0.03, k0.z - (k0.z - a0.z) * 0.5), (0.04 * g, 0.03, 0.13))              # Schienbeinschoner
        # Hose: Konus mit Saum
        capsule(bm, (h0.x, h0.y + 0.008, h0.z + 0.02), (h0.x + s * 0.008, h0.y + 0.004, L['shortsHem']), 0.104 * th, 0.083 * th, seg=22)
    body = mesh_obj(name, bm)
    remesh_union(body, voxel=0.0075, smooth_iter=8, smooth_fac=0.7, target_tris=4200)
    # --- Hände und Schuhe als eigene Hüllen
    parts = [body]
    for s in (-1, 1):
        side = 'Left' if s > 0 else 'Right'
        w0 = J[side + 'Hand'][0]
        bm = bmesh.new()
        ellipsoid(bm, (w0.x + s * 0.045, w0.y, w0.z), (0.055, 0.043, 0.021))                         # Handteller
        ellipsoid(bm, (w0.x + s * 0.118, w0.y + 0.002, w0.z - 0.008), (0.048, 0.040, 0.016), rot=(0, s * 0.25, 0))  # Finger
        capsule(bm, (w0.x + s * 0.02, w0.y - 0.03, w0.z - 0.004), (w0.x + s * 0.075, w0.y - 0.058, w0.z - 0.01), 0.014, 0.011)  # Daumen
        h = mesh_obj(side + 'Hand', bm)
        remesh_union(h, voxel=0.005, smooth_iter=4, smooth_fac=0.5, target_tris=260)
        parts.append(h)
        a0 = J[side + 'Foot'][0]
        t0 = J[side + 'ToeBase'][0]
        bm = bmesh.new()
        heel_y = a0.y + 0.045
        toe_y = t0.y - 0.115
        mid = (heel_y + toe_y) / 2
        ellipsoid(bm, (a0.x, mid, 0.048), (0.050, (heel_y - toe_y) / 2, 0.045))                     # Schaft
        capsule(bm, (a0.x, a0.y + 0.01, 0.03), (a0.x, a0.y + 0.008, L['bootTop']), 0.046, 0.041)     # Knöchel
        capsule(bm, (a0.x, heel_y - 0.025, 0.007), (a0.x, toe_y + 0.03, 0.007), 0.046, 0.04, ell=(1.0, 0.22), up=(1, 0, 0))  # Sohle
        f = mesh_obj(side + 'Boot', bm)
        remesh_union(f, voxel=0.005, smooth_iter=3, smooth_fac=0.4, target_tris=320)
        # Sohle flach auf z=0
        for v in f.data.vertices:
            if v.co.z < 0.0:
                v.co.z = 0.0
        parts.append(f)
    select_only(parts, body)
    bpy.ops.object.join()
    return body, L


HEADS = [
    dict(id=0, name='oval', jaw=1.00, chin=1.00, nose=1.00, cheek=1.00, brow=1.00, ear=1.00),
    dict(id=1, name='breit', jaw=1.12, chin=0.92, nose=1.10, cheek=1.10, brow=1.05, ear=1.05),
    dict(id=2, name='schmal', jaw=0.90, chin=1.12, nose=1.05, cheek=0.92, brow=0.95, ear=0.95),
    dict(id=3, name='kantig', jaw=1.08, chin=1.06, nose=0.92, cheek=1.04, brow=1.12, ear=1.00),
]



def head_rings(hs, grow=0.0):
    """Kopfprofil relativ zum Kopfgelenk: (z, rx, ry, cy). grow = Aufdickung (Haare)."""
    jw, chn = hs['jaw'], hs['chin']
    R = [
        (-0.022 - 0.008 * (chn - 1) * 3, 0.016 * jw, 0.013, -0.074 - 0.006 * (chn - 1) * 3),
        (-0.006, 0.036 * jw, 0.030, -0.064),
        (0.012, 0.052 * jw, 0.056, -0.042),
        (0.032, 0.061 * jw, 0.074, -0.026),
        (0.056, 0.066 * (1 + (jw - 1) * 0.5), 0.088, -0.013),
        (0.080, 0.071 * hs['cheek'] ** 0.3, 0.095, -0.006),
        (0.105, 0.075, 0.098, 0.000),
        (0.130, 0.077, 0.098, 0.004),
        (0.155, 0.073, 0.093, 0.006),
        (0.178, 0.061, 0.079, 0.008),
        (0.196, 0.040, 0.054, 0.010),
        (0.207, 0.012, 0.016, 0.010),
    ]
    if grow:
        R = [(z + (grow * 0.8 if i == len(R) - 1 else grow * 0.3 if i == len(R) - 2 else 0), rx + grow, ry + grow, cy) for i, (z, rx, ry, cy) in enumerate(R)]
    return R


def build_head(J, hs, name):
    """Kopfhülle in Welt-Ruhepose (wird in Kopfknochen-Raum exportiert)."""
    o = J['Head'][0]
    bm = bmesh.new()
    loft(bm, [(o.z + z, rx, ry, o.y + cy) for (z, rx, ry, cy) in head_rings(hs)], seg=36, power=2.15)
    for s in (-1, 1):
        ellipsoid(bm, o + Vector((s * 0.073, 0.006, 0.088)), (0.012 * hs['ear'], 0.021 * hs['ear'], 0.030 * hs['ear']), rot=(0.15, 0, -s * 0.25))  # Ohr
        ellipsoid(bm, o + Vector((s * 0.040 * hs['cheek'], -0.060, 0.077)), (0.024, 0.02, 0.014))   # Wangenknochen
    ellipsoid(bm, o + Vector((0, -0.080, 0.113)), (0.056, 0.016, 0.011 * hs['brow']))             # Stirnwulst
    n = hs['nose']
    ellipsoid(bm, o + Vector((0, -0.097, 0.088)), (0.010 * n, 0.014 * n, 0.026 * n), rot=(-0.3, 0, 0))  # Nasenrücken
    ellipsoid(bm, o + Vector((0, -0.108 - 0.003 * (n - 1) * 5, 0.069)), (0.014 * n, 0.012 * n, 0.010 * n))  # Nasenspitze
    ellipsoid(bm, o + Vector((0, -0.096, 0.045)), (0.024, 0.010, 0.009))                          # Lippen
    ellipsoid(bm, o + Vector((0, -0.082 - 0.004 * (hs['chin'] - 1) * 5, 0.004)), (0.02 * hs['jaw'], 0.012, 0.016))  # Kinnspitze
    h = mesh_obj(name, bm)
    remesh_union(h, voxel=0.003, smooth_iter=8, smooth_fac=0.6, target_tris=1200)
    return h


def weight_body(body, arm):
    """Bone-Heat-Gewichte; Finger und Endknochen werden auf die Hand/Kette zusammengelegt."""
    for b in arm.data.bones:
        n = b.name[len(PFX):]
        b.use_deform = not (n.endswith('_End') or any(f in n for f in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky')))
    body.data.validate(clean_customdata=False)
    select_only([body, arm], arm)
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    select_only([body])
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    # Kopf ist eigene Hülle: Hals oben voll auf Head/Neck lassen (Heat macht das)
    return body
