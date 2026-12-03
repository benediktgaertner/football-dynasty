"""Frisuren und Bärte (Football Dynasty). Alles relativ zum Kopfgelenk der Grundstatur.

Haare liegen als geschlossene Schale auf der Kopfoberfläche (head_rings), dazu Zusatzvolumen
(Dutt, Zopf, Afro ...). Alles wird per Voxel-Remesh vereinigt und dezimiert.
"""
import bpy, bmesh, math, random
from mathutils import Vector
from fdlib import *
from fd_body import head_rings, HEADS


def head_surface(hs):
    R = head_rings(hs)

    def at(z):
        if z <= R[0][0]:
            return R[0][1:]
        for i in range(len(R) - 1):
            z0, z1 = R[i][0], R[i + 1][0]
            if z <= z1:
                t = (z - z0) / (z1 - z0)
                return tuple(R[i][k] + (R[i + 1][k] - R[i][k]) * t for k in (1, 2, 3))
        return R[-1][1:]

    def base(a, z, power=2.15):
        rx, ry, cy = at(z)
        c, s = math.cos(a), math.sin(a)
        k = (abs(c) ** power + abs(s) ** power) ** (-1.0 / power)
        return Vector((rx * c * k, cy + ry * s * k, z))

    def point(a, z, grow=0.0):
        p = base(a, z)
        if not grow:
            return p
        # Normale über numerische Ableitung der Fläche
        e = 1e-3
        da = base(a + e, z) - base(a - e, z)
        dz = base(a, min(R[-1][0], z + e)) - base(a, z - e)
        n = da.cross(dz)
        if n.length < 1e-9:
            n = Vector((0, 0, 1))
        n.normalize()
        if n.dot(p - Vector((0, 0.005, 0.105))) < 0:
            n = -n
        return p + n * grow
    return point, R[-1][0]


def hairline(a, front=0.150, side=0.112, back=0.048, temple=0.0):
    """Haaransatz-Höhe je Azimut (a=-pi/2 vorne, 0/pi Seite, +pi/2 hinten)."""
    f = (math.sin(a) + 1) / 2          # 0 vorne … 1 hinten
    if f < 0.5:
        u = f / 0.5
        z = front + (side - front) * (u ** 0.9)
        # Geheimratsecken: Schläfen zurück
        z += temple * math.exp(-((u - 0.35) / 0.18) ** 2)
    else:
        u = (f - 0.5) / 0.5
        z = side + (back - side) * (u ** 1.4)
    return z


def shell(bm, hs, z_lo, thick, a0=-math.pi, a1=math.pi, na=48, nz=14, top=None, inner=-0.006, closed=True):
    """Geschlossene Schale über der Kopfoberfläche zwischen z_lo(a) und Scheitel."""
    point, ztop = head_surface(hs)
    ztop = top if top is not None else ztop - 0.001
    cols_o, cols_i = [], []
    n = na if closed else na + 1
    for i in range(n):
        a = a0 + (a1 - a0) * i / na
        zl = z_lo(a)
        co, ci = [], []
        for j in range(nz + 1):
            u = j / nz
            z = zl + (ztop - zl) * (1 - (1 - u) ** 1.6) if u < 1 else ztop
            edge = min(1.0, (z - zl) / 0.018)
            t = thick(a, z) * (0.25 + 0.75 * edge * edge * (3 - 2 * edge))
            co.append(bm.verts.new(point(a, z, t)))
            ci.append(bm.verts.new(point(a, z, inner)))
        cols_o.append(co)
        cols_i.append(ci)
    m = len(cols_o)
    for i in range(m if closed else m - 1):
        i2 = (i + 1) % m
        for j in range(nz):
            bm.faces.new((cols_o[i][j], cols_o[i2][j], cols_o[i2][j + 1], cols_o[i][j + 1]))
            bm.faces.new((cols_i[i][j + 1], cols_i[i2][j + 1], cols_i[i2][j], cols_i[i][j]))
        bm.faces.new((cols_o[i][0], cols_i[i][0], cols_i[i2][0], cols_o[i2][0]))
    if not closed:
        for i in (0, m - 1):
            for j in range(nz):
                bm.faces.new((cols_o[i][j], cols_o[i][j + 1], cols_i[i][j + 1], cols_i[i][j]))
    top_o = bm.verts.new(Vector((0, sum(c[-1].co.y for c in cols_o) / m, max(c[-1].co.z for c in cols_o) + 0.002)))
    top_i = bm.verts.new(Vector((0, sum(c[-1].co.y for c in cols_i) / m, ztop + inner)))
    for i in range(m if closed else m - 1):
        i2 = (i + 1) % m
        bm.faces.new((cols_o[i][-1], cols_o[i2][-1], top_o))
        bm.faces.new((cols_i[i2][-1], cols_i[i][-1], top_i))


def tk(side, top, z_side=0.11, z_top=0.19):
    def f(a, z):
        u = max(0.0, min(1.0, (z - z_side) / (z_top - z_side)))
        return side + (top - side) * u
    return f


HAIR = [
    # id, name, scalp: Einfärbung der Kopfhaut (Stoppeln), mesh: hat Geometrie
    dict(id=0, name='Glatze', scalp=0.0),
    dict(id=1, name='Rasiert', scalp=0.85),
    dict(id=2, name='Kurz', scalp=1.0),
    dict(id=3, name='Tolle', scalp=1.0),
    dict(id=4, name='Seitenscheitel', scalp=1.0),
    dict(id=5, name='Mittellang', scalp=1.0),
    dict(id=6, name='Afro', scalp=1.0),
    dict(id=7, name='Dutt', scalp=1.0),
    dict(id=8, name='Zopf', scalp=1.0),
    dict(id=9, name='Lang', scalp=1.0),
    dict(id=10, name='Irokese', scalp=0.55),
    dict(id=11, name='Locken', scalp=1.0),
    dict(id=12, name='Dreadlocks', scalp=1.0),
    dict(id=13, name='Flattop', scalp=0.9),
    dict(id=14, name='Stachelig', scalp=1.0),
    dict(id=15, name='Geheimratsecken', scalp=0.8),
]


def build_hair(hid, o, name):
    """Gibt das Haar-Objekt (Welt-Ruhepose der Grundstatur) zurück oder None."""
    hs = HEADS[0]
    rnd = random.Random(100 + hid)
    bm = bmesh.new()
    base = lambda **k: (lambda a: hairline(a, **k))
    if hid in (0, 1):
        bm.free()
        return None
    if hid == 2:
        shell(bm, hs, base(), tk(0.006, 0.011))
    elif hid == 3:
        shell(bm, hs, base(), tk(0.005, 0.012))
        ellipsoid(bm, (0, -0.045, 0.195), (0.05, 0.05, 0.03), rot=(-0.3, 0, 0))
        ellipsoid(bm, (0, -0.075, 0.172), (0.045, 0.03, 0.025), rot=(-0.6, 0, 0))
    elif hid == 4:
        shell(bm, hs, base(), lambda a, z: 0.008 + 0.010 * max(0, math.cos(a)) * (z > 0.15) + 0.006 * (z > 0.17))
        ellipsoid(bm, (0.02, -0.04, 0.192), (0.06, 0.055, 0.025), rot=(0, -0.2, 0))
    elif hid == 5:
        shell(bm, hs, base(side=0.085, back=0.02, front=0.142), tk(0.016, 0.022))
        ellipsoid(bm, (0, 0.06, 0.05), (0.07, 0.05, 0.06))
    elif hid == 6:
        shell(bm, hs, base(front=0.145), tk(0.03, 0.05))
        ellipsoid(bm, (0, 0.012, 0.165), (0.112, 0.124, 0.092))
    elif hid == 7:
        shell(bm, hs, base(), tk(0.006, 0.009))
        ellipsoid(bm, (0, 0.085, 0.18), (0.034, 0.03, 0.032))
    elif hid == 8:
        shell(bm, hs, base(), tk(0.007, 0.010))
        capsule(bm, (0, 0.10, 0.12), (0, 0.125, -0.02), 0.022, 0.012)
        ellipsoid(bm, (0, 0.098, 0.12), (0.016, 0.014, 0.014))
    elif hid == 9:
        shell(bm, hs, base(side=0.07, back=0.0, front=0.146), tk(0.014, 0.018))
        ellipsoid(bm, (0, 0.05, -0.0), (0.082, 0.065, 0.11))
        for s in (-1, 1):
            capsule(bm, (s * 0.07, 0.0, 0.11), (s * 0.075, 0.02, -0.06), 0.016, 0.02)
    elif hid == 10:
        ellipsoid(bm, (0, -0.002, 0.18), (0.016, 0.105, 0.05))
        ellipsoid(bm, (0, 0.035, 0.205), (0.012, 0.06, 0.02))
    elif hid == 11:
        shell(bm, hs, base(front=0.146), tk(0.015, 0.024))
        point, _ = head_surface(hs)
        for i in range(60):
            a = rnd.uniform(-math.pi, math.pi)
            z = rnd.uniform(hairline(a) + 0.005, 0.2)
            p = point(a, z, 0.02)
            ellipsoid(bm, p, (0.016, 0.016, 0.016), seg=10, rings=6)
    elif hid == 12:
        shell(bm, hs, base(front=0.146), tk(0.012, 0.016))
        point, _ = head_surface(hs)
        for i in range(16):
            a = -math.pi * 0.15 + (math.pi * 1.3) * i / 15
            a = a if i % 2 == 0 else -a + math.pi
            z = hairline(a) + 0.01
            p = point(a, z, 0.014)
            q = Vector((p.x * 1.15, p.y * 1.1 + 0.01, p.z - rnd.uniform(0.11, 0.17)))
            capsule(bm, p, q, 0.009, 0.007, seg=8, rings=3)
    elif hid == 13:
        shell(bm, hs, base(), tk(0.004, 0.006))
        loft(bm, [(0.16, 0.072, 0.088, 0.0), (0.205, 0.07, 0.085, 0.0), (0.228, 0.065, 0.08, 0.002)], seg=24, power=3.5)
    elif hid == 14:
        shell(bm, hs, base(), tk(0.008, 0.012))
        point, _ = head_surface(hs)
        for i in range(22):
            a = rnd.uniform(-math.pi * 0.9, math.pi * 0.1) if i < 14 else rnd.uniform(-math.pi, math.pi)
            z = rnd.uniform(0.16, 0.205)
            p = point(a, z, 0.0)
            n = (p - Vector((0, 0.0, 0.11))).normalized()
            capsule(bm, p, p + n * rnd.uniform(0.035, 0.05), 0.012, 0.002, seg=8, rings=3)
    elif hid == 15:
        shell(bm, hs, base(front=0.175, temple=0.035), tk(0.004, 0.007))
    h = mesh_obj(name, bm)
    remesh_union(h, voxel=0.0032, smooth_iter=4 if hid not in (11, 14, 12) else 2, smooth_fac=0.5,
                 target_tris=900 if hid in (11, 12, 14) else 600)
    for v in h.data.vertices:
        v.co += o
    return h


BEARDS = [
    dict(id=0, name='Ohne', stubble=0.0),
    dict(id=1, name='Stoppeln', stubble=0.7),
    dict(id=2, name='Dreitage', stubble=1.0),
    dict(id=3, name='Vollbart', stubble=1.0),
    dict(id=4, name='Kinnbart', stubble=0.35),
    dict(id=5, name='Schnauzer', stubble=0.3),
    dict(id=6, name='Langer Bart', stubble=1.0),
]


def build_beard(bid, hs, o, name):
    if bid in (0, 1, 2):
        return None
    bm = bmesh.new()
    if bid in (3, 6):
        # Schale über Kiefer: Azimut vorne +-110°, von unter dem Kinn bis Wangenlinie
        def zlo(a):
            return -0.03

        def zhi(a):
            f = abs(a + math.pi / 2) / (math.pi * 0.6)   # 0 vorne … 1 Seite
            return 0.034 + (0.105 - 0.034) * min(1, f) ** 0.7
        point, _ = head_surface(hs)
        na, nz = 30, 8
        a0, a1 = -math.pi / 2 - math.pi * 0.62, -math.pi / 2 + math.pi * 0.62
        th = 0.012 if bid == 3 else 0.016
        cols = []
        for i in range(na + 1):
            a = a0 + (a1 - a0) * i / na
            co, ci = [], []
            for j in range(nz + 1):
                z = zlo(a) + (zhi(a) - zlo(a)) * j / nz
                t = th * (1 - 0.6 * (j / nz) ** 2)
                co.append(bm.verts.new(point(a, z, t)))
                ci.append(bm.verts.new(point(a, z, -0.008)))
            cols.append((co, ci))
        for i in range(na):
            (o1, i1), (o2, i2) = cols[i], cols[i + 1]
            for j in range(nz):
                bm.faces.new((o1[j], o2[j], o2[j + 1], o1[j + 1]))
                bm.faces.new((i1[j + 1], i2[j + 1], i2[j], i1[j]))
            bm.faces.new((o1[0], i1[0], i2[0], o2[0]))
            bm.faces.new((o2[nz], i2[nz], i1[nz], o1[nz]))
        for (co, ci) in (cols[0], cols[-1]):
            for j in range(nz):
                bm.faces.new((co[j], co[j + 1], ci[j + 1], ci[j]))
        ellipsoid(bm, (0, -0.05, -0.02), (0.045 * hs['jaw'], 0.04, 0.02))          # unter dem Kinn
        ellipsoid(bm, (0, -0.097, 0.054), (0.028, 0.01, 0.007))                    # Schnurrbart
        if bid == 6:
            ellipsoid(bm, (0, -0.082, -0.03), (0.04 * hs['jaw'], 0.03, 0.05))
    elif bid == 4:
        ellipsoid(bm, (0, -0.086 - 0.004 * (hs['chin'] - 1) * 5, 0.0), (0.02, 0.014, 0.026))
        ellipsoid(bm, (0, -0.099, 0.054), (0.026, 0.009, 0.006))
        for s in (-1, 1):
            capsule(bm, (s * 0.022, -0.097, 0.05), (s * 0.02, -0.092, 0.02), 0.005, 0.005, seg=8, rings=3)
    elif bid == 5:
        ellipsoid(bm, (0, -0.099, 0.054), (0.03, 0.011, 0.008))
    h = mesh_obj(name, bm)
    remesh_union(h, voxel=0.0025, smooth_iter=3, smooth_fac=0.5, target_tris=500)
    for v in h.data.vertices:
        v.co += o
    return h
