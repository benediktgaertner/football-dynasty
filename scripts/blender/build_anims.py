"""Football Dynasty – Bewegungsbibliothek bauen.

Aufruf: python scripts/blender/build_anims.py   (oder blender -b -P …)
Eingabe:  assets/mixamo/*.fbx (32 Mixamo-Clips, gemeinsames Skelett)
Ausgabe:  apps/web/public/models/anims.glb   (alle Clips auf dem Grundskelett, 30 fps, Wurzelbewegung entfernt)
          apps/web/public/models/clips.json  (Dauer, Tempo m/s, Kontaktzeitpunkte, Standfuß, Wurzelweg, Ausstieg)
          assets/blender/anims.blend         (editierbare Quelle: Skelett + Aktionen)

Eigene Clips: Idle, GK_Ready, Walk/Run/Sprint (aus Jog abgeleitet), Jockey, Shield, Volley sowie
gespiegelte Varianten (_M: anderer Fuß bzw. andere Seite).
"""
import sys, os, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector, Quaternion, Matrix
from fdlib import *

OUT_WEB = os.environ.get('FD_OUT_WEB', os.path.join(REPO, 'apps', 'web', 'public', 'models'))
OUT_BLEND = os.environ.get('FD_OUT_BLEND', os.path.join(REPO, 'assets', 'blender'))
FPS = 30
DEFORM = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
          'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
          'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']


def mirror_name(n):
    return n.replace('Left', '#').replace('Right', 'Left').replace('#', 'Right')


class Clip:
    """Abgetastete Pose je Frame: bone -> (loc, quat) im Knochen-Basisraum, dazu Weltpunkte zur Analyse."""
    def __init__(self, name, frames, world=None):
        self.name = name
        self.frames = frames          # list[dict[bone] = (Vector loc, Quaternion rot)]
        self.world = world or []      # list[dict[point] = Vector]  (Meter, Blender-Welt)
        self.meta = dict(name=name, loop=False, contacts=[], tags=[])

    @property
    def duration(self):
        return (len(self.frames) - 1) / FPS


# --------------------------------------------------------------------------------- Abtasten
def sample_fbx(name, master):
    arm, meshes = import_fbx(name)
    for m in meshes:
        bpy.data.objects.remove(m)
    act = arm.animation_data.action
    f0, f1 = act.frame_range
    sc = bpy.context.scene
    src_fps = 60.0
    n = int(round((f1 - f0) / src_fps * FPS)) + 1
    frames, world = [], []
    for i in range(n):
        f = f0 + i * src_fps / FPS
        sc.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
        fr, w = {}, {}
        for b in DEFORM:
            pb = arm.pose.bones[PFX + b]
            loc, rot, _ = pb.matrix_basis.decompose()
            fr[b] = (loc.copy(), rot.copy())
        mw = arm.matrix_world
        for p in ('Hips', 'Head', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'):
            pb = arm.pose.bones[PFX + p]
            w[p] = (mw @ pb.head).copy()
        w['LeftToe'] = (mw @ arm.pose.bones[PFX + 'LeftToeBase'].tail).copy()
        w['RightToe'] = (mw @ arm.pose.bones[PFX + 'RightToeBase'].tail).copy()
        w['fwd'] = (mw.to_3x3() @ (arm.pose.bones[PFX + 'Hips'].matrix.to_3x3() @ Vector((0, 0, 1)))).copy()
        frames.append(fr)
        world.append(w)
    bpy.data.objects.remove(arm)
    for a in list(bpy.data.actions):
        if a.users == 0:
            bpy.data.actions.remove(a)
    return Clip(name, frames, world)


# --------------------------------------------------------------------------------- Werkzeuge
def hips_rest(master):
    b = master.data.bones[PFX + 'Hips']
    return b.matrix_local.to_3x3()


def set_pose(master, fr):
    for b, (loc, rot) in fr.items():
        pb = master.pose.bones[PFX + b]
        pb.location = loc
        pb.rotation_quaternion = rot
    bpy.context.view_layer.update()


def read_pose(master):
    fr = {}
    for b in DEFORM:
        loc, rot, _ = master.pose.bones[PFX + b].matrix_basis.decompose()
        fr[b] = (loc.copy(), rot.copy())
    return fr


def hips_arm(master, loc):
    """Hüftverschiebung (Basis) -> Armatur-Raum (cm; x links, y oben, z vorn)."""
    return hips_rest(master) @ loc


def hips_basis(master, d):
    return hips_rest(master).inverted() @ d


def strip_root(clip, master, mode):
    """Horizontale Wurzelbewegung entfernen. mode='loop': lineare Drift (Tempo), 'all': komplette Bahn.
    Speichert Wurzelweg (m, Charakterraum x=links, z=vorn) und Tempo."""
    pts = [hips_arm(master, fr['Hips'][0]) for fr in clip.frames]
    n = len(pts)
    T = clip.duration
    d0 = pts[0]
    root = []
    rest = Vector((0, 0, 0))   # Basis 0 = Ruhepose
    resid = []
    for i, p in enumerate(pts):
        if mode == 'loop':
            t = i / (n - 1)
            drift = Vector(((pts[-1].x - d0.x) * t, 0, (pts[-1].z - d0.z) * t))
        else:
            drift = Vector((p.x - d0.x, 0, p.z - d0.z))
        root.append((round(drift.x / 100, 4), round(drift.z / 100, 4)))
        resid.append(Vector((p.x - drift.x, p.y, p.z - drift.z)))
    # Loops: um den Mittelwert pendeln; Aktionen: horizontal fest auf der Ruhepose
    mx = sum(r.x for r in resid) / n
    mz = sum(r.z for r in resid) / n
    for i, r in enumerate(resid):
        if mode == 'loop':
            q = Vector((r.x - mx, r.y, r.z - mz))
        else:
            q = Vector((0.0, r.y, 0.0))
        loc, rot = clip.frames[i]['Hips']
        clip.frames[i]['Hips'] = (hips_basis(master, q), rot)
    dx, dz = (pts[-1].x - d0.x) / 100, (pts[-1].z - d0.z) / 100
    clip.meta['rootTotal'] = [round(dx, 3), round(dz, 3)]
    if mode == 'loop':
        clip.meta['velocity'] = [round(dx / T, 3), round(dz / T, 3)]
        clip.meta['speed'] = round(math.hypot(dx, dz) / T, 3)
    else:
        clip.meta['root'] = root[::2] if len(root) > 40 else root   # 15 Hz reicht für Versatz
        clip.meta['rootHz'] = FPS / 2 if len(root) > 40 else FPS


def retime(clip, factor, name):
    """Neue Dauer = alte * factor (Slerp zwischen Frames)."""
    n0 = len(clip.frames)
    n1 = max(2, int(round((n0 - 1) * factor)) + 1)
    out = []
    for i in range(n1):
        s = i / (n1 - 1) * (n0 - 1)
        a = int(math.floor(s))
        b = min(n0 - 1, a + 1)
        t = s - a
        fr = {}
        for bn in DEFORM:
            la, ra = clip.frames[a][bn]
            lb, rb = clip.frames[b][bn]
            fr[bn] = (la.lerp(lb, t), ra.slerp(rb, t))
        out.append(fr)
    c = Clip(name, out)
    return c


def amplify(clip, k, name, keep=('Hips',), hip_bob=1.0, per_bone=None):
    """Rotationen um die mittlere Pose skalieren (k<1 ruhiger, k>1 kräftiger)."""
    n = len(clip.frames)
    mean = {}
    for bn in DEFORM:
        q = clip.frames[0][bn][1].copy()
        acc = Vector((0, 0, 0, 0))
        for fr in clip.frames:
            r = fr[bn][1]
            if r.dot(q) < 0:
                r = -r
            acc += Vector((r.w, r.x, r.y, r.z))
        # Achtung: Vector.normalize() normiert 4D-Vektoren nur über x, y, z – daher als Quaternion normieren
        mean[bn] = Quaternion((acc[0], acc[1], acc[2], acc[3])).normalized()
    hl = [fr['Hips'][0] for fr in clip.frames]
    hm = sum(hl, Vector((0, 0, 0))) / n
    out = []
    for fr in clip.frames:
        nf = {}
        for bn in DEFORM:
            loc, r = fr[bn]
            kk = (per_bone or {}).get(bn, k)
            d = mean[bn].inverted() @ r
            if d.w < 0:
                d = -d
            d = Quaternion().slerp(d, kk) if kk <= 1 else _qpow(d, kk)
            nf[bn] = (loc, mean[bn] @ d)
        loc = fr['Hips'][0]
        nf['Hips'] = (hm + (loc - hm) * hip_bob, nf['Hips'][1])
        out.append(nf)
    return Clip(name, out)


def _qpow(q, k):
    ang = 2 * math.acos(max(-1, min(1, q.w)))
    if ang < 1e-6:
        return Quaternion()
    axis = Vector((q.x, q.y, q.z)).normalized()
    return Quaternion(axis, ang * k)


REST = {}


def init_rest(master):
    for b in DEFORM:
        bone = master.data.bones[PFX + b]
        REST[b] = (bone.matrix_local.copy(), bone.parent.name[len(PFX):] if bone.parent else None)


def fk(fr):
    """Pose-Matrizen im Armatur-Raum aus Basiswerten (Blender-Regel: M = Mp · Lp⁻¹ · L · Basis)."""
    M = {}
    for b in DEFORM:
        L, par = REST[b]
        loc, rot = fr[b]
        basis = Matrix.Translation(loc) @ rot.to_matrix().to_4x4()
        M[b] = (M[par] @ REST[par][0].inverted() @ L @ basis) if par else (L @ basis)
    return M


def ik(M):
    fr = {}
    for b in DEFORM:
        L, par = REST[b]
        basis = ((M[par] @ REST[par][0].inverted() @ L).inverted() @ M[b]) if par else (L.inverted() @ M[b])
        loc, rot, _ = basis.decompose()
        fr[b] = (loc, rot)
    return fr


S_MIR = Matrix.Diagonal((-1, 1, 1, 1))


def mirror(clip, name):
    """Exakte Spiegelung an der Mittelebene (x) inkl. Verdrehung: M' = S·M·L⁻¹·S·L'."""
    out = []
    for fr in clip.frames:
        M = fk(fr)
        M2 = {}
        for b in DEFORM:
            src = mirror_name(b)
            M2[b] = S_MIR @ M[src] @ REST[src][0].inverted() @ S_MIR @ REST[b][0]
        out.append(ik(M2))
    return Clip(name, out)


def armature_rotate(master, clip, bone, axis, angle_fn):
    """Zusätzliche Drehung eines Knochens um eine Achse im Armatur-Raum (x links, y oben, z vorn)."""
    out = []
    n = len(clip.frames)
    for i, fr in enumerate(clip.frames):
        set_pose(master, fr)
        pb = master.pose.bones[PFX + bone]
        a = angle_fn(i / max(1, n - 1), i)
        if abs(a) > 1e-6:
            m = pb.matrix.copy()
            q = Quaternion(Vector(axis), a).to_matrix().to_4x4()
            head = m.translation.copy()
            m2 = Matrix.Translation(head) @ q @ Matrix.Translation(-head) @ m
            pb.matrix = m2
            bpy.context.view_layer.update()
        out.append(read_pose(master))
    return Clip(clip.name, out)


def crop(clip, t0, t1, name):
    a = int(round(t0 * FPS))
    b = int(round(t1 * FPS))
    c = Clip(name, clip.frames[a:b + 1], clip.world[a:b + 1] if clip.world else [])
    return c


def pose_clip(master, name, dur, poses):
    """Clip aus Schlüsselposen [(t, {bone: (axis, deg)}, hipsDrop_cm)] – Drehungen in Armatur-Achsen ab Ruhepose."""
    n = int(round(dur * FPS)) + 1
    keyed = []
    for (t, rots, drop) in poses:
        set_pose(master, {b: (Vector(), Quaternion()) for b in DEFORM})
        for b in DEFORM:
            if b not in rots:
                continue
            for (axis, deg) in rots[b]:
                pb = master.pose.bones[PFX + b]
                m = pb.matrix.copy()
                head = m.translation.copy()
                q = Quaternion(Vector(axis), math.radians(deg)).to_matrix().to_4x4()
                pb.matrix = Matrix.Translation(head) @ q @ Matrix.Translation(-head) @ m
                bpy.context.view_layer.update()
        fr = read_pose(master)
        # Bodenkontakt halten: tiefster Zeh auf z=0 (Welt), drop = zusätzliches Absenken in cm (nur Oberkörper-Atmung: 0)
        mw = master.matrix_world
        zmin = min((mw @ master.pose.bones[PFX + t].head).z for t in ('LeftToeBase', 'RightToeBase'))
        heel = min((mw @ master.pose.bones[PFX + t].head).z for t in ('LeftFoot', 'RightFoot'))
        zmin = min(zmin, heel - 0.087)
        d = hips_basis(master, Vector((0, -zmin * 100 - drop, 0)))
        fr['Hips'] = (fr['Hips'][0] + d, fr['Hips'][1])
        keyed.append((t, fr))
    out = []
    for i in range(n):
        t = i / FPS
        k = 0
        while k < len(keyed) - 1 and keyed[k + 1][0] <= t:
            k += 1
        if k >= len(keyed) - 1:
            out.append(keyed[-1][1])
            continue
        (ta, fa), (tb, fb) = keyed[k], keyed[k + 1]
        s = (t - ta) / (tb - ta)
        s = s * s * (3 - 2 * s)
        fr = {}
        for b in DEFORM:
            fr[b] = (fa[b][0].lerp(fb[b][0], s), fa[b][1].slerp(fb[b][1], s))
        out.append(fr)
    return Clip(name, out)


# --------------------------------------------------------------------------------- Analyse
def foot_speed(clip, master):
    """Tempo aus dem Standfuß des Clips ohne Wurzelbewegung (m/s) – Grundlage gegen Fußrutschen."""
    pts = []
    for fr in clip.frames:
        set_pose(master, fr)
        mw = master.matrix_world
        pts.append(((mw @ master.pose.bones[PFX + 'LeftToeBase'].head).copy(), (mw @ master.pose.bones[PFX + 'RightToeBase'].head).copy()))
    v = []
    for i in range(1, len(pts)):
        for k in (0, 1):
            a, b = pts[i - 1][k], pts[i][k]
            low = min(p[k].z for p in pts)
            if b.z < low + 0.035:
                v.append(((b - a) * FPS).xy)
    if not v:
        return 0.0, [0.0, 0.0]
    vx = sorted(x.x for x in v)[len(v) // 2]
    vy = sorted(x.y for x in v)[len(v) // 2]
    # Welt: Charakter blickt nach -Y, links = +X -> Charakterraum (x=links, z=vorn)
    return math.hypot(vx, vy), [round(-vx, 3), round(vy, 3)]


def peak(clip, point, t0=0.0, t1=None, axis=None):
    """Zeitpunkt der höchsten Geschwindigkeit eines Weltpunkts."""
    w = clip.world
    best, bt = -1, 0
    for i in range(1, len(w)):
        t = i / FPS
        if t < t0 or (t1 is not None and t > t1):
            continue
        d = (w[i][point] - w[i - 1][point]) * FPS
        s = d.length if axis is None else abs(d[axis])
        if s > best:
            best, bt = s, t
    return round(bt, 3), round(best, 2)


def extreme(clip, point, comp, mode='max', t0=0.0, t1=None):
    w = clip.world
    vals = [(i / FPS, w[i][point][comp]) for i in range(len(w)) if i / FPS >= t0 and (t1 is None or i / FPS <= t1)]
    t, v = (max if mode == 'max' else min)(vals, key=lambda x: x[1])
    return round(t, 3), round(v, 3)


def yaw_change(clip):
    if not clip.world:
        return 0.0
    a, b = clip.world[0]['fwd'], clip.world[-1]['fwd']
    return round(math.degrees(math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y)), 1)


# --------------------------------------------------------------------------------- Schreiben
def write_action(master, clip):
    act = bpy.data.actions.new(clip.name)
    master.animation_data_create()
    master.animation_data.action = act
    for i, fr in enumerate(clip.frames):
        for bn in DEFORM:
            pb = master.pose.bones[PFX + bn]
            loc, rot = fr[bn]
            pb.rotation_quaternion = rot
            pb.keyframe_insert('rotation_quaternion', frame=i, group=pb.name)
            if bn == 'Hips':
                pb.location = loc
                pb.keyframe_insert('location', frame=i, group=pb.name)
    act.use_fake_user = True
    tr = master.animation_data.nla_tracks.new()
    tr.name = clip.name
    st = tr.strips.new(clip.name, 0, act)
    st.name = clip.name
    tr.mute = True
    master.animation_data.action = None
    return act


def main():
    t0 = time.time()
    clear_scene()
    bpy.context.scene.render.fps = FPS
    master, meshes = import_fbx('Jog_Forward')
    for m in meshes:
        bpy.data.objects.remove(m)
    master.animation_data_clear()
    master.name = 'fd_rig'
    for pb in master.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    init_rest(master)
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    src = {}
    import glob
    for f in sorted(glob.glob(os.path.join(MIXAMO, '*.fbx'))):
        n = os.path.basename(f)[:-4]
        src[n] = sample_fbx(n, master)
    print('abgetastet', len(src), round(time.time() - t0, 1))
    clips = []

    LOOPS = ['Jog_Forward', 'Jog_Backward', 'Jog_Strafe_Left', 'Jog_Strafe_Right', 'Jog_Forward_Diagonal', 'Jog_Forward_Diagonal_1',
             'Jog_Backward_Diagonal', 'Jog_Backward_Diagonal_1', 'Dribble', 'Goalkeeper_Sidestep']
    for n, c in src.items():
        c.meta['source'] = 'mixamo'
        c.meta['yaw'] = yaw_change(c)
        if n in LOOPS:
            c.meta['loop'] = True
            strip_root(c, master, 'loop')
        else:
            strip_root(c, master, 'all')
        clips.append(c)

    J = src['Jog_Forward']
    # Eigene Locomotion aus Jog
    walk = amplify(J, 0.62, 'Walk', hip_bob=0.35, per_bone={'Spine': 0.4, 'Spine1': 0.4, 'Spine2': 0.4, 'LeftArm': 0.45, 'RightArm': 0.45, 'LeftForeArm': 0.3, 'RightForeArm': 0.3})
    walk = retime(walk, 1.2, 'Walk')
    ARMS1 = {'LeftArm': 1.0, 'RightArm': 1.0, 'LeftForeArm': 1.0, 'RightForeArm': 1.0, 'LeftShoulder': 1.0, 'RightShoulder': 1.0, 'LeftHand': 1.0, 'RightHand': 1.0}
    # Run: ≈ 4,8 m/s, Zyklus 0,6 s (≈ 1,45 m je Schritt); Sprint: ≈ 7 m/s, Zyklus 0,5 s (≈ 1,75 m je Schritt,
    # 4 Schritte/s) – Oberschenkel und Knie deutlich weiter, Arme kräftiger, Oberkörper 13° vor. Schnelle Läufe
    # entstehen so über die Schrittlänge statt über ein höheres Abspieltempo (Trippeln).
    run = retime(amplify(J, 1.2, 'Run', hip_bob=1.1, per_bone={**ARMS1, 'LeftUpLeg': 1.4, 'RightUpLeg': 1.4, 'LeftLeg': 1.2, 'RightLeg': 1.2}), 0.76, 'Run')
    run = armature_rotate(master, run, 'Spine', (1, 0, 0), lambda u, i: math.radians(7))
    sprint = retime(amplify(J, 1.4, 'Sprint', hip_bob=1.2, per_bone={**ARMS1, 'LeftArm': 1.2, 'RightArm': 1.2, 'LeftForeArm': 1.08, 'RightForeArm': 1.08,
                                                                     'LeftUpLeg': 1.7, 'RightUpLeg': 1.7, 'LeftLeg': 1.4, 'RightLeg': 1.4}), 0.64, 'Sprint')
    sprint = armature_rotate(master, sprint, 'Spine', (1, 0, 0), lambda u, i: math.radians(13))
    for c in (walk, run, sprint):
        c.meta['loop'] = True
        c.meta['source'] = 'abgeleitet aus Jog_Forward'
        clips.append(c)

    # Idle / Torwart-Grundstellung / Jockey / Abschirmen
    A = {'LeftArm': [((0, 0, 1), -74)], 'RightArm': [((0, 0, 1), 74)],
         'LeftForeArm': [((1, 0, 0), -14)], 'RightForeArm': [((1, 0, 0), -14)],
         'LeftUpLeg': [((1, 0, 0), -6), ((0, 0, 1), 2)], 'RightUpLeg': [((1, 0, 0), -6), ((0, 0, 1), -2)],
         'LeftLeg': [((1, 0, 0), 12)], 'RightLeg': [((1, 0, 0), 12)],
         'LeftFoot': [((1, 0, 0), -6)], 'RightFoot': [((1, 0, 0), -6)], 'Spine': [((1, 0, 0), 3)]}
    B = {k: list(v) for k, v in A.items()}
    B['Spine1'] = [((1, 0, 0), 2.5)]
    B['LeftArm'] = [((0, 0, 1), -71)]
    B['RightArm'] = [((0, 0, 1), 71)]
    idle = pose_clip(master, 'Idle', 3.0, [(0, A, 0), (1.5, B, 0.4), (3.0, A, 0)])
    idle.meta.update(loop=True, source='Schlüsselposen')
    clips.append(idle)

    ss = src['Goalkeeper_Sidestep']
    # Torwart-Grundstellung: schulterbreit (≈ 55 cm Fußabstand), Knie gebeugt, Oberkörper leicht vor,
    # Hände vor dem Körper auf Hüfthöhe – leichtes Wippen (Mixamo-Sidestep steht mit > 1 m Fußabstand zu breit)
    G1 = {'LeftUpLeg': [((1, 0, 0), -30), ((0, 0, 1), 8)], 'RightUpLeg': [((1, 0, 0), -30), ((0, 0, 1), -8)],
          'LeftLeg': [((1, 0, 0), 56)], 'RightLeg': [((1, 0, 0), 56)],
          'LeftFoot': [((1, 0, 0), -24)], 'RightFoot': [((1, 0, 0), -24)],
          'Spine': [((1, 0, 0), 20)], 'Spine1': [((1, 0, 0), 10)], 'Neck': [((1, 0, 0), -16)], 'Head': [((1, 0, 0), -10)],
          'LeftArm': [((0, 0, 1), -64), ((1, 0, 0), -22)], 'RightArm': [((0, 0, 1), 64), ((1, 0, 0), -22)],
          'LeftForeArm': [((1, 0, 0), -34)], 'RightForeArm': [((1, 0, 0), -34)]}
    G2 = {k: list(v) for k, v in G1.items()}
    G2['LeftUpLeg'] = [((1, 0, 0), -33), ((0, 0, 1), 8)]
    G2['RightUpLeg'] = [((1, 0, 0), -33), ((0, 0, 1), -8)]
    G2['LeftLeg'] = [((1, 0, 0), 61)]
    G2['RightLeg'] = [((1, 0, 0), 61)]
    G2['LeftFoot'] = [((1, 0, 0), -26)]
    G2['RightFoot'] = [((1, 0, 0), -26)]
    gk = pose_clip(master, 'GK_Ready', 1.2, [(0, G1, 0), (0.6, G2, 0), (1.2, G1, 0)])
    gk.meta.update(loop=True, source='Schlüsselposen (Torwart-Grundstellung)')
    clips.append(gk)

    jk = Clip('Jockey', [dict(fr) for fr in ss.frames])
    jk.meta = dict(ss.meta)
    jk.meta['name'] = 'Jockey'
    for fr in jk.frames:
        for b in ('LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftShoulder', 'RightShoulder', 'LeftHand', 'RightHand'):
            fr[b] = idle.frames[0][b]
    jk.meta['source'] = 'Goalkeeper_Sidestep mit Feldspieler-Armen'
    clips.append(jk)

    S1 = {'LeftArm': [((0, 0, 1), -40), ((0, 1, 0), 25)], 'RightArm': [((0, 0, 1), 72)],
          'LeftForeArm': [((0, 1, 0), 20)], 'RightForeArm': [((1, 0, 0), -25)],
          'LeftUpLeg': [((1, 0, 0), -24), ((0, 0, 1), 8)], 'RightUpLeg': [((1, 0, 0), -18), ((0, 0, 1), -8)],
          'LeftLeg': [((1, 0, 0), 34)], 'RightLeg': [((1, 0, 0), 30)],
          'LeftFoot': [((1, 0, 0), -10)], 'RightFoot': [((1, 0, 0), -12)],
          'Spine': [((1, 0, 0), 12), ((0, 1, 0), 12)], 'Spine1': [((1, 0, 0), 6)], 'Neck': [((0, 1, 0), 18)]}
    S2 = {k: list(v) for k, v in S1.items()}
    S2['Spine'] = [((1, 0, 0), 14), ((0, 1, 0), 16)]
    S2['LeftArm'] = [((0, 0, 1), -34), ((0, 1, 0), 30)]
    shield = pose_clip(master, 'Shield', 1.6, [(0, S1, 0), (0.8, S2, 0.5), (1.6, S1, 0)])
    shield.meta.update(loop=True, source='Schlüsselposen')
    clips.append(shield)

    # Torjubel und Reaktionen (Schlüsselposen): Arme hoch mit Wippen, zum Himmel zeigen, Klatschen, Enttäuschung
    LEGS = {k: A[k] for k in ('LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot')}
    BEND = {'LeftUpLeg': [((1, 0, 0), -16), ((0, 0, 1), 3)], 'RightUpLeg': [((1, 0, 0), -16), ((0, 0, 1), -3)],
            'LeftLeg': [((1, 0, 0), 30)], 'RightLeg': [((1, 0, 0), 30)], 'LeftFoot': [((1, 0, 0), -14)], 'RightFoot': [((1, 0, 0), -14)]}
    UP = {'LeftArm': [((0, 1, 0), -12), ((0, 0, 1), 58)], 'RightArm': [((0, 1, 0), 12), ((0, 0, 1), -58)],
          'LeftForeArm': [((0, 0, 1), 12)], 'RightForeArm': [((0, 0, 1), -12)],
          'Spine': [((1, 0, 0), -5)], 'Spine1': [((1, 0, 0), -3)], 'Neck': [((1, 0, 0), -10)], 'Head': [((1, 0, 0), -8)]}
    UP2 = {**UP, 'LeftArm': [((0, 1, 0), -16), ((0, 0, 1), 66)], 'RightArm': [((0, 1, 0), 16), ((0, 0, 1), -66)]}
    ch = pose_clip(master, 'Cheer', 2.4, [(0, {**A}, 0), (0.3, {**UP, **LEGS}, 0), (0.55, {**UP2, **BEND}, 5), (0.8, {**UP, **LEGS}, 0),
                                          (1.05, {**UP2, **BEND}, 5), (1.3, {**UP, **LEGS}, 0), (1.55, {**UP2, **BEND}, 5), (1.8, {**UP, **LEGS}, 0), (2.4, {**UP, **LEGS}, 0)])
    SKY = {**A, 'RightArm': [((0, 1, 0), 10), ((0, 0, 1), -84)], 'RightForeArm': [((0, 0, 1), -6)], 'LeftArm': [((0, 0, 1), -68), ((1, 0, 0), -6)],
           'Spine': [((1, 0, 0), -7)], 'Neck': [((1, 0, 0), -16)], 'Head': [((1, 0, 0), -12)]}
    sky = pose_clip(master, 'Point_Sky', 2.4, [(0, {**A}, 0), (0.35, SKY, 0), (1.6, {**SKY, 'Spine': [((1, 0, 0), -9)]}, 0), (2.4, SKY, 0)])
    CL = {**A, 'LeftArm': [((0, 0, 1), -70), ((1, 0, 0), -55)], 'RightArm': [((0, 0, 1), 70), ((1, 0, 0), -55)],
          'LeftForeArm': [((1, 0, 0), -50), ((0, 1, 0), -62)], 'RightForeArm': [((1, 0, 0), -50), ((0, 1, 0), 62)]}
    CO = {**CL, 'LeftForeArm': [((1, 0, 0), -50), ((0, 1, 0), -44)], 'RightForeArm': [((1, 0, 0), -50), ((0, 1, 0), 44)]}
    clap = pose_clip(master, 'Clap', 2.0, [(0, {**A}, 0)] + [(0.25 + i * 0.22, CO if i % 2 == 0 else CL, 0) for i in range(8)])
    DJ = {**A, 'Spine': [((1, 0, 0), 16)], 'Spine1': [((1, 0, 0), 8)], 'Neck': [((1, 0, 0), 14)], 'Head': [((1, 0, 0), 14)],
          'LeftArm': [((0, 0, 1), -76), ((1, 0, 0), -8)], 'RightArm': [((0, 0, 1), 76), ((1, 0, 0), -8)],
          'LeftForeArm': [((1, 0, 0), -18)], 'RightForeArm': [((1, 0, 0), -18)]}
    DJ2 = {**DJ, 'Neck': [((1, 0, 0), 20)], 'Head': [((1, 0, 0), 18), ((0, 1, 0), 10)]}
    dej = pose_clip(master, 'Dejected', 2.4, [(0, {**A}, 0), (0.5, DJ, 0), (1.5, DJ2, 0), (2.4, DJ, 0)])
    for c in (ch, sky, clap, dej):
        c.meta.update(source='Schlüsselposen (Torjubel/Reaktion)', exitT=c.duration)
        clips.append(c)

    # Volley: Strike_Foward_Jog mit höher geführtem Schussbein
    sv = src['Strike_Foward_Jog']
    tc, _ = peak(sv, 'RightToe', 0.2, 0.8)
    volley = Clip('Volley', [dict(fr) for fr in sv.frames], sv.world)
    volley = armature_rotate(master, volley, 'RightUpLeg', (1, 0, 0), lambda u, i: -math.radians(34) * math.exp(-((i / FPS - tc) / 0.16) ** 2))
    volley = armature_rotate(master, volley, 'Spine', (1, 0, 0), lambda u, i: -math.radians(12) * math.exp(-((i / FPS - tc) / 0.2) ** 2))
    volley.world = sv.world
    volley.meta = dict(sv.meta)
    volley.meta.update(name='Volley', source='Strike_Foward_Jog, Schussbein angehoben')
    clips.append(volley)

    # Spiegelungen (anderer Fuß / andere Seite)
    MIR = ['Kick_Soccerball', 'Soccer_Pass', 'Strike_Foward_Jog', 'Soccer_Penalty_Kick', 'Goalkeeper_Diving_Save', 'Goalkeeper_Sidestep',
           'Soccer_Tackle', 'Soccer_Tackle_1', 'Soccer_Spin', 'Jockey', 'Volley', 'Header', 'Receive', 'Goalkeeper_Drop_Kick']
    byname = {c.name: c for c in clips}
    for n in MIR:
        c = byname[n]
        m = mirror(c, n + '_M')
        m.meta = dict(c.meta)
        m.meta['name'] = n + '_M'
        m.meta['source'] = 'gespiegelt: ' + n
        if 'root' in m.meta:
            m.meta['root'] = [(-x, z) for (x, z) in m.meta['root']]
        if 'velocity' in m.meta:
            m.meta['velocity'] = [-m.meta['velocity'][0], m.meta['velocity'][1]]
        if 'rootTotal' in m.meta:
            m.meta['rootTotal'] = [-m.meta['rootTotal'][0], m.meta['rootTotal'][1]]
        m.meta['yaw'] = -c.meta.get('yaw', 0)
        m.world = [{mirror_name(k): Vector((-v.x, v.y, v.z)) for k, v in w.items()} for w in c.world]
        for w in m.world:
            if 'fwd' in w:
                pass
        clips.append(m)
    print('abgeleitet', len(clips), round(time.time() - t0, 1))

    # Tempo (Standfuß) und Kontakte
    for c in clips:
        c.meta['duration'] = round(c.duration, 3)
        if c.meta.get('loop'):
            sp, vel = foot_speed(c, master)
            c.meta['footSpeed'] = round(sp, 3)
            c.meta['footVelocity'] = vel
            if 'speed' not in c.meta:
                c.meta['speed'] = round(sp, 3)
                c.meta['velocity'] = vel
        contacts(c)
    for c in clips:
        write_action(master, c)
    print('aktionen', round(time.time() - t0, 1))

    # Der FBX-Import stellt die Szene auf die Bildrate der Quelle (Mixamo: 60 fps). Unsere Frames sind mit 30 fps
    # abgetastet – ohne Zurücksetzen schreibt der glTF-Export alle Clips mit halber Dauer (doppeltes Tempo).
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.render.fps_base = 1.0
    os.makedirs(OUT_WEB, exist_ok=True)
    os.makedirs(OUT_BLEND, exist_ok=True)
    meta = [c.meta for c in clips]
    with open(os.path.join(OUT_WEB, 'clips.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=0)
    select_only([master])
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT_WEB, 'anims.glb'), export_format='GLB', use_selection=True,
        export_animations=True, export_animation_mode='NLA_TRACKS', export_skins=False, export_yup=True,
        export_frame_step=1, export_force_sampling=True, export_def_bones=False, export_materials='NONE',
        export_anim_single_armature=True, export_reset_pose_bones=True, export_optimize_animation_size=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_BLEND, 'anims.blend'), compress=True)
    print('fertig', len(clips), 'Clips', round(time.time() - t0, 1), 's')


# Kontaktpunkte: automatisch (Spitzengeschwindigkeit/Extremlage) mit Clip-spezifischer Regel
CONTACT_RULES = {
    'Kick_Soccerball': ('peak', 'LeftToe', 'foot_L'), 'Soccer_Pass': ('peak', 'RightToe', 'foot_R'),
    'Strike_Foward_Jog': ('peak', 'RightToe', 'foot_R'), 'Soccer_Penalty_Kick': ('peak', 'RightToe', 'foot_R'),
    'Volley': ('peak', 'RightToe', 'foot_R'), 'Goalkeeper_Drop_Kick': ('peak', 'RightToe', 'foot_R'),
    'Soccer_Tackle': ('peak', 'RightToe', 'foot_R'), 'Soccer_Tackle_1': ('peak', 'LeftToe', 'foot_L'),
    'Soccer_Header': ('peak', 'Head', 'head'), 'Header': ('peak', 'Head', 'head'),
    'Goalkeeper_Catch': ('max', 'LeftHand', 'hands', 2), 'Goalkeeper_Scoop': ('min', 'LeftHand', 'hands', 2),
    'Goalkeeper_Diving_Save': ('peak', 'LeftHand', 'hands'), 'Throw_In': ('peak', 'RightHand', 'hands'),
    'Goalie_Throw': ('peak', 'RightHand', 'hand_R'), 'Goalkeeper_Pass': ('peak', 'RightHand', 'hand_R'),
    'Goalkeeper_Placing_Ball': ('min', 'RightHand', 'hand_R', 2), 'Receive_Soccerball': ('peak', 'RightToe', 'foot_R'),
    'Soccer_Spin': ('peak', 'RightToe', 'foot_R'), 'Scissor_Kick': ('peak', 'RightToe', 'foot_R'),
    'Receive': ('min', 'Hips', 'chest', 2), 'Center_Block': ('min', 'Hips', 'body', 2),
}


def contacts(c):
    base = c.name[:-2] if c.name.endswith('_M') else c.name
    rule = CONTACT_RULES.get(base)
    if not rule or not c.world:
        return
    kind, pt, part = rule[0], rule[1], rule[2]
    if c.name.endswith('_M'):
        pt = mirror_name(pt)
        part = part.replace('_L', '_X').replace('_R', '_L').replace('_X', '_R')
    if kind == 'peak':
        t, v = peak(c, pt, 0.12, c.duration - 0.1)
        c.meta['contacts'] = [dict(t=t, part=part, speed=v)]
    else:
        t, v = extreme(c, pt, rule[3], kind, 0.1, c.duration - 0.1)
        c.meta['contacts'] = [dict(t=t, part=part, height=v)]
    if part.startswith('foot'):
        plant = 'L' if part.endswith('R') else 'R'
        c.meta['plant'] = plant
    t = c.meta['contacts'][0]['t']
    c.meta['exitT'] = round(min(c.duration, t + 0.45), 3)


if __name__ == '__main__':
    main()
