"""Football Dynasty – Tor (Pfosten, Latte, Netzbügel, Netz) für die 3D-Ansicht.

Aufruf (headless):  /opt/bl/venv/bin/python scripts/blender/build_goal.py
Ausgabe:            apps/web/public/models/goal.glb  (+ assets/blender/goal.blend, Vorschau goal_preview.png)

Maße nach Regel: lichte Weite 7,32 m, Höhe 2,44 m, runde Pfosten/Latte Ø 12 cm (weiß).
Lokales Tor-Koordinatensystem (wie in der Web-Ansicht, nach glTF-Export Y oben):
  x = 0 Torlinie (Hinterkante der Pfosten), x < 0 hinter dem Tor (Netztiefe), y oben, z entlang der Torbreite.
In Blender: X = x, Z = y, Y = −z.

Objekte im GLB (Namen werden in der Web-Ansicht gesucht):
  Frame_LOD0 / Frame_LOD1   Pfosten + Latte (weiß, glatt), nah fein / fern grob
  Support_LOD0 / Support_LOD1  Netzbügel: oben nach hinten, schräg zum Boden, Bodenrahmen (hellgrau, Metall)
  Net_Roof, Net_Back, Net_SideL, Net_SideR  Netzflächen als Gitter (0,3 m) mit leichtem Durchhang;
                            UV in Maschen (1 UV = 1 Masche à 12 cm) – die Maschen zeichnet die Web-Ansicht als Textur,
                            die Gitterpunkte bewegt sie bei einem Treffer (Netzbewegung).
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fdlib  # noqa: E402

GOAL_W, GOAL_H, R = 7.32, 2.44, 0.06
DEPTH_TOP, DEPTH_BOTTOM = 1.0, 2.2   # Netzbügel: oben 1,0 m, am Boden 2,2 m hinter der Linie
MESH = 0.12                          # Maschenweite (UV-Einheit)
GRID = 0.3                           # Gitterabstand der Netz-Geometrie
SAG = 0.07                           # Durchhang des Netzes (m)
ZW = GOAL_W / 2


def P(x, y, z):
    """Tor-Koordinaten (x hinten negativ, y oben, z Breite) → Blender."""
    return Vector((x, -z, y))


def tube(bm, a, b, r, seg):
    fdlib.capsule(bm, a, b, r, r, seg=seg, rings=2)


def frame(name, seg, joints):
    bm = bmesh.new()
    zp = ZW + R  # Pfostenmitte
    for s in (-1, 1):
        tube(bm, P(-R, 0, s * zp), P(-R, GOAL_H + R, s * zp), R, seg)
    tube(bm, P(-R, GOAL_H + R, -zp - R * 0.5), P(-R, GOAL_H + R, zp + R * 0.5), R, seg)
    if joints:  # runde Ecken Pfosten/Latte
        for s in (-1, 1):
            fdlib.ellipsoid(bm, P(-R, GOAL_H + R, s * zp), (R * 1.02, R * 1.02, R * 1.02), seg=seg, rings=max(6, seg // 2))
    o = fdlib.mesh_obj(name, bm)
    o.data.materials.append(fdlib.flat_mat('GoalWhite', (0.96, 0.96, 0.96), 0.3))
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def supports(name, seg, bends):
    bm = bmesh.new()
    r = 0.025
    for s in (-1, 1):
        z = s * (ZW + 0.02)
        top0, top1, bot = P(-2 * R, GOAL_H, z), P(-DEPTH_TOP, GOAL_H, z), P(-DEPTH_BOTTOM, 0.02, z)
        tube(bm, top0, top1, r, seg)
        if bends:  # Knick als kurzer Bogen
            pts = [top1.lerp(bot, t) + Vector((0, 0, 0)) for t in (0, 0.5, 1)]
            mid = P(-DEPTH_TOP - 0.35, GOAL_H - 0.55, z)
            tube(bm, top1, mid, r, seg)
            tube(bm, mid, bot, r, seg)
        else:
            tube(bm, top1, bot, r, seg)
        # Bodenrahmen seitlich: Pfostenfuß → hinten
        tube(bm, P(-2 * R, 0.02, z), bot, r, seg)
    # Bodenrahmen hinten quer
    tube(bm, P(-DEPTH_BOTTOM, 0.02, -ZW - 0.02), P(-DEPTH_BOTTOM, 0.02, ZW + 0.02), r, seg)
    o = fdlib.mesh_obj(name, bm)
    o.data.materials.append(fdlib.flat_mat('GoalSupport', (0.78, 0.8, 0.82), 0.45))
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def grid(name, corner, eu, ev, nu, nv, sag_dir, uv_len):
    """Netzfläche: corner + u·eu + v·ev (u, v ∈ 0…1), Durchhang in sag_dir (Mitte am stärksten)."""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    verts = []
    for j in range(nv + 1):
        row = []
        for i in range(nu + 1):
            u, v = i / nu, j / nv
            sag = SAG * math.sin(math.pi * u) * math.sin(math.pi * v)
            p = corner + eu * u + ev * v + sag_dir * sag
            row.append(bm.verts.new(p))
        verts.append(row)
    for j in range(nv):
        for i in range(nu):
            f = bm.faces.new((verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]))
            for loop, (ii, jj) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))):
                loop[uvl].uv = (ii / nu * uv_len[0] / MESH, jj / nv * uv_len[1] / MESH)
    o = fdlib.mesh_obj(name, bm)
    o.data.materials.append(fdlib.flat_mat('Net', (1, 1, 1), 0.9))
    return o


def nets():
    cells = lambda L: max(2, round(L / GRID))
    # Dach: Latte → oberer Netzbügel
    roof = grid('Net_Roof', P(-R, GOAL_H + 0.01, -ZW), P(-DEPTH_TOP + R, 0, 0), P(0, 0, GOAL_W), cells(DEPTH_TOP), cells(GOAL_W),
                Vector((0, 0, -1)), (DEPTH_TOP, GOAL_W))
    # Rückwand: oben hinten → Boden hinten (schräg)
    back_len = math.hypot(DEPTH_BOTTOM - DEPTH_TOP, GOAL_H)
    back = grid('Net_Back', P(-DEPTH_TOP, GOAL_H, -ZW), P(0, 0, GOAL_W), P(-(DEPTH_BOTTOM - DEPTH_TOP), -GOAL_H, 0), cells(GOAL_W), cells(back_len),
                P(0.6, 0, 0).normalized(), (GOAL_W, back_len))
    sides = []
    for s, nm in ((-1, 'Net_SideR'), (1, 'Net_SideL')):
        z = s * ZW
        # Seitenteil als Viereck Pfosten unten/oben → Bügel oben/unten (Trapez), Gitter in Tiefe × Höhe
        bm = bmesh.new()
        uvl = bm.loops.layers.uv.new('UVMap')
        nu, nv = cells(DEPTH_BOTTOM), cells(GOAL_H)
        rows = []
        for j in range(nv + 1):
            v = j / nv
            y = GOAL_H * v
            xb = -(DEPTH_BOTTOM + (DEPTH_TOP - DEPTH_BOTTOM) * v)  # hintere Kante bei Höhe y
            row = []
            for i in range(nu + 1):
                u = i / nu
                x = -R + (xb + R) * u
                sag = SAG * 0.6 * math.sin(math.pi * u) * math.sin(math.pi * v)
                row.append(bm.verts.new(P(x, y, z - s * sag)))
            rows.append(row)
        for j in range(nv):
            for i in range(nu):
                f = bm.faces.new((rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]))
                for loop, vv in zip(f.loops, (rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i])):
                    loop[uvl].uv = (-vv.co.x / MESH, vv.co.z / MESH)
        o = fdlib.mesh_obj(nm, bm)
        o.data.materials.append(fdlib.flat_mat('Net', (1, 1, 1), 0.9))
        sides.append(o)
    return [roof, back, *sides]


def main():
    fdlib.clear_scene()
    objs = [frame('Frame_LOD0', 24, True), frame('Frame_LOD1', 8, False), supports('Support_LOD0', 10, True), supports('Support_LOD1', 5, False), *nets()]
    for o in objs:
        print(o.name, fdlib.tri_count(o), 'Dreiecke')
    out_glb = os.path.join(fdlib.REPO, 'apps', 'web', 'public', 'models', 'goal.glb')
    fdlib.select_only(objs)
    bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', use_selection=True, export_apply=True,
                              export_normals=True, export_texcoords=True, export_materials='EXPORT', export_yup=True)
    os.makedirs(os.path.join(fdlib.REPO, 'assets', 'blender'), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(fdlib.REPO, 'assets', 'blender', 'goal.blend'))
    if '--preview' in sys.argv:
        for o in objs:
            o.hide_render = o.name.endswith('LOD1')
        fdlib.setup_render((900, 520), 16, (0.42, 0.55, 0.42))
        fdlib.camera((4.5, -6.5, 2.6), (-1.0, 0, 1.1), lens=32)
        fdlib.render(os.path.join(os.environ.get('FD_PREVIEW_DIR', fdlib.REPO), 'goal_preview.png'))
    print('geschrieben:', out_glb)


if __name__ == '__main__':
    main()
