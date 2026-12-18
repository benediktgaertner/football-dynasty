"""Football Dynasty – modularer Stadion-Baukasten (Blender, headless).

Aufruf:   /opt/bl/venv/bin/python scripts/blender/build_stadium_kit.py [--preview]
Ausgabe:  apps/web/public/models/stadium_kit.glb  (+ assets/blender/stadium_kit.blend, Vorschau stadium_kit_preview.png)

Die Tribünen selbst (Ränge, Sitzstufen) entstehen in der Web-Ansicht aus Kapazität und Vereinsdesign – so stimmen
die gezeichneten Plätze mit der Kapazität überein. Der Baukasten liefert alles Bauliche drumherum als Einzelteile, die
die Web-Ansicht je Stadiontyp (20 Typen, src/match3d/stadiumTypes.ts) instanziert, skaliert und platziert:

  Bauteil         Einheit / Ursprung                                      Verwendung
  Truss           1 m Fachwerk-Modul entlang +x, Höhe 1, Ursprung unten  Dachträger an der Dachkante (gereiht)
  Rafter          Kragträger 1 m entlang +x (Tiefe), verjüngt            Dachträger über den Rängen (alle 8–10 m)
  Column          Stütze Ø 0,5 m, Höhe 1 (skaliert), Fußplatte           Dachstützen vorn (klassische Tribünen)
  Mast            Pylon Höhe 1 (skaliert), verjüngt, Kopf                 Seilabgehängte Dächer
  Cable           Seil Ø 8 cm, Länge 1 entlang +y (Web: zwischen Punkten) Abspannung Mast → Dachkante
  Arch            Halbbogen Radius 1 (gleichmäßig skaliert)               Bogendach über den Längsseiten
  Membrane        Sattelfläche 1 × 1 (skaliert)                           Membrandach-Felder
  FloodTower      Gittermast 40 m mit Plattform                           Flutlicht in den Ecken
  FloodHead       Scheinwerferfeld 6 × 4 (Lampen leuchtend)               Kopf der Flutlichtmasten
  FloodPole       Rohrmast 22 m mit kleinem Kopf                          kleine Plätze
  LampBar         Scheinwerferleiste 1 m (2 Lampen)                       Flutlicht an der Dachkante (gereiht)
  Tunnel          Spielertunnel: Mundloch + ausfahrbarer Tunnel 8 m       Mitte Haupttribüne
  Vomitory        Mundloch/Eingang 2,4 × 2,2 m mit dunkler Öffnung        Zugänge in den Rängen
  Stair           Treppenstufe 1 m breit, Auftritt/Steigung 1 (skaliert)   Treppen in den Gassen (je Reihe)
  CornerTower     Treppenturm 10 × 8 m, Höhe 1 (skaliert)                 offene Ecken
  Scoreboard      Anzeigetafel 14 × 6 m mit Rahmen und Stütze             Ecken/Dach
  Entrance        Eingangsgebäude mit Drehkreuzen 10 × 5 × 4 m            hinter den Tribünen
  Facade          Fassadenfeld 1 × 1 mit Lisenen                          Rückwände (gereiht)

Koordinaten: Blender Z oben; glTF-Export mit +Y oben (Web: x = Blender X, y = Blender Z, z = −Blender Y).
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fdlib  # noqa: E402

MATS = {}


def mat(name, rgb, rough=0.6, metal=0.0, emit=0.0):
    if name in MATS:
        return MATS[name]
    m = fdlib.flat_mat(name, rgb, rough)
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Metallic'].default_value = metal
    if emit > 0:
        p.inputs['Emission Color'].default_value = (*rgb, 1)
        p.inputs['Emission Strength'].default_value = emit
    MATS[name] = m
    return m


def steel():
    return mat('KitSteel', (0.72, 0.74, 0.77), 0.45, 0.6)


def bar(bm, a, b, r, seg=4):
    """Schlankes Prisma ohne Kappen (Stäbe in Fachwerken: wenige Dreiecke)."""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized()
    v = d.cross(u).normalized()
    ring = lambda c: [bm.verts.new(c + (u * math.cos(2 * math.pi * k / seg + math.pi / seg) + v * math.sin(2 * math.pi * k / seg + math.pi / seg)) * r) for k in range(seg)]
    r0, r1 = ring(a), ring(b)
    for k in range(seg):
        bm.faces.new((r0[k], r0[(k + 1) % seg], r1[(k + 1) % seg], r1[k]))


def box(bm, c, s):
    res = bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(c)) @ Matrix.Diagonal((s[0], s[1], s[2], 1)), verts=res['verts'])


def finish(name, bm, materials, smooth=False):
    o = fdlib.mesh_obj(name, bm)
    for m in materials:
        o.data.materials.append(m)
    for p in o.data.polygons:
        p.use_smooth = smooth
    return o


def multi(name, parts):
    """Mehrere Materialien: parts = [(material, builder(bm)), …] → ein Objekt mit Materialindizes."""
    bm = bmesh.new()
    mats = []
    for m, fn in parts:
        before = set(bm.faces)
        fn(bm)
        idx = len(mats)
        mats.append(m)
        for f in bm.faces:
            if f not in before:
                f.material_index = idx
    return finish(name, bm, mats)


# ---------------------------------------------------------------- Bauteile
def truss():
    def b(bm):
        r = 0.045
        for y in (-0.25, 0.25):
            bar(bm, (0, y, 0), (1, y, 0), r)
            bar(bm, (0, y, 1), (1, y, 1), r)
            bar(bm, (0, y, 0), (0, y, 1), r * 0.8)
            bar(bm, (0, y, 0), (1, y, 1), r * 0.7)  # Diagonale
        bar(bm, (0, -0.25, 1), (0, 0.25, 1), r * 0.6)
        bar(bm, (0, -0.25, 0), (0, 0.25, 0), r * 0.6)
    return multi('Truss', [(steel(), b)])


def rafter():
    bm = bmesh.new()
    # verjüngter I-Träger als schlanker Keil: hinten 0,9 m hoch, vorn 0,25 m
    v = [bm.verts.new(p) for p in [(0, -0.15, 0), (1, -0.15, 0.55), (1, 0.15, 0.55), (0, 0.15, 0),
                                   (0, -0.15, 0.9), (1, -0.15, 0.8), (1, 0.15, 0.8), (0, 0.15, 0.9)]]
    for f in [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]:
        bm.faces.new([v[i] for i in f])
    return finish('Rafter', bm, [steel()])


def column():
    def b(bm):
        fdlib.capsule(bm, (0, 0, 0.05), (0, 0, 1), 0.25, 0.22, seg=12, rings=1)
        box(bm, (0, 0, 0.025), (0.8, 0.8, 0.05))
    return multi('Column', [(steel(), b)])


def mast():
    def b(bm):
        fdlib.capsule(bm, (0, 0, 0), (0, 0, 1), 0.012, 0.006, seg=12, rings=1)
        fdlib.ellipsoid(bm, (0, 0, 1), (0.012, 0.012, 0.012), seg=10, rings=6)
    return multi('Mast', [(mat('KitMastWhite', (0.93, 0.93, 0.92), 0.4, 0.3), b)])


def cable():
    bm = bmesh.new()
    fdlib.capsule(bm, (0, 0, 0), (0, 1, 0), 0.04, 0.04, seg=5, rings=1)
    return finish('Cable', bm, [mat('KitCable', (0.25, 0.26, 0.28), 0.5, 0.6)])


def arch():
    bm = bmesh.new()
    n = 28
    pts = [Vector((math.cos(math.pi * i / n), 0, math.sin(math.pi * i / n))) for i in range(n + 1)]
    for a, b in zip(pts, pts[1:]):
        bar(bm, a, b, 0.018, 8)
    return finish('Arch', bm, [mat('KitMastWhite', (0.93, 0.93, 0.92), 0.4, 0.3)], smooth=True)


def membrane():
    bm = bmesh.new()
    n = 8
    vs = [[bm.verts.new((i / n, j / n, 0.08 * math.sin(math.pi * i / n) - 0.06 * math.sin(math.pi * j / n))) for i in range(n + 1)] for j in range(n + 1)]
    for j in range(n):
        for i in range(n):
            bm.faces.new((vs[j][i], vs[j][i + 1], vs[j + 1][i + 1], vs[j + 1][i]))
    return finish('Membrane', bm, [mat('KitMembrane', (0.95, 0.95, 0.93), 0.7)], smooth=True)


def flood_head(bm_lamp, bm_frame, c=(0, 0, 0), w=6, h=4, size=0.7):
    cx, cy, cz = c
    box(bm_frame, (cx, cy + 0.25, cz), (w * size + 0.4, 0.3, h * size + 0.4))
    for i in range(w):
        for j in range(h):
            x = cx + (i - (w - 1) / 2) * size
            z = cz + (j - (h - 1) / 2) * size
            box(bm_lamp, (x, cy - 0.02, z), (size * 0.82, 0.12, size * 0.82))


def flood_tower():
    lampm, framem = mat('KitLamp', (1.0, 0.98, 0.9), 0.3, 0, 6.0), steel()
    def frame(bm):
        H = 40.0
        legs = [(-1.2, -1.2), (1.2, -1.2), (1.2, 1.2), (-1.2, 1.2)]
        top = [(x * 0.35, y * 0.35) for x, y in legs]
        for (x0, y0), (x1, y1) in zip(legs, top):
            bar(bm, (x0, y0, 0), (x1, y1, H), 0.09)
        segs = 10
        for k in range(segs):
            z0, z1 = H * k / segs, H * (k + 1) / segs
            f0, f1 = 1 - 0.65 * k / segs, 1 - 0.65 * (k + 1) / segs
            for a in range(4):
                (xa, ya), (xb, yb) = legs[a], legs[(a + 1) % 4]
                bar(bm, (xa * f0, ya * f0, z0), (xb * f1, yb * f1, z1), 0.04)
                bar(bm, (xb * f0, yb * f0, z0), (xa * f1, ya * f1, z1), 0.04)
        box(bm, (0, 0, H + 0.2), (3.2, 3.2, 0.3))  # Plattform
    def lamps(bm):
        pass
    bm = bmesh.new(); fr = bmesh.new()
    frame(fr)
    lamp_bm = bmesh.new()
    flood_head(lamp_bm, fr, (0, -1.4, 43.2), 6, 4, 0.75)
    o = fdlib.mesh_obj('FloodTower', fr)
    o.data.materials.append(framem)
    l = fdlib.mesh_obj('FloodTowerLamps', lamp_bm)
    l.data.materials.append(lampm)
    bm.free()
    return [o, l]


def flood_pole():
    fr, lb = bmesh.new(), bmesh.new()
    fdlib.capsule(fr, (0, 0, 0), (0, 0, 22), 0.35, 0.18, seg=10, rings=1)
    flood_head(lb, fr, (0, -0.4, 22.8), 3, 2, 0.6)
    o = fdlib.mesh_obj('FloodPole', fr)
    o.data.materials.append(steel())
    l = fdlib.mesh_obj('FloodPoleLamps', lb)
    l.data.materials.append(mat('KitLamp', (1.0, 0.98, 0.9), 0.3, 0, 6.0))
    return [o, l]


def lamp_bar():
    fr, lb = bmesh.new(), bmesh.new()
    box(fr, (0.5, 0.12, 0), (1.0, 0.12, 0.35))
    for x in (0.25, 0.75):
        box(lb, (x, 0.0, 0), (0.42, 0.1, 0.3))
    o = fdlib.mesh_obj('LampBar', fr)
    o.data.materials.append(steel())
    l = fdlib.mesh_obj('LampBarLamps', lb)
    l.data.materials.append(mat('KitLamp', (1.0, 0.98, 0.9), 0.3, 0, 6.0))
    return [o, l]


def tunnel():
    conc, canopy, dark = mat('KitConcrete', (0.55, 0.56, 0.57), 0.9), mat('KitCanopy', (0.12, 0.13, 0.15), 0.5, 0.2), mat('KitDark', (0.03, 0.03, 0.035), 1.0)
    def mouth(bm):
        box(bm, (0, -0.2, 1.5), (4.2, 0.6, 0.6))   # Sturz
        box(bm, (-1.9, -0.2, 0.6), (0.4, 0.6, 1.8))
        box(bm, (1.9, -0.2, 0.6), (0.4, 0.6, 1.8))
    def tube(bm):
        # ausfahrbarer Tunnel: Bögen (Rippen) 8 m Richtung Feld (−y)
        n = 10
        for k in range(n + 1):
            y = -0.5 - 7.5 * k / n
            prev = None
            for i in range(9):
                a = math.pi * i / 8
                p = Vector((1.35 * math.cos(a), y, 0.05 + 2.5 * math.sin(a)))
                if prev is not None:
                    bar(bm, prev, p, 0.06, 5)
                prev = p
        # Bespannung als dunkle Hülle
        ring = []
        for k in (0, 1):
            y = -0.5 - 7.5 * k
            ring.append([bm.verts.new((1.3 * math.cos(math.pi * i / 8), y, 0.05 + 2.45 * math.sin(math.pi * i / 8))) for i in range(9)])
        for i in range(8):
            bm.faces.new((ring[0][i], ring[0][i + 1], ring[1][i + 1], ring[1][i]))
    def hole(bm):
        box(bm, (0, 0.15, 0.75), (3.4, 0.2, 1.5))
    return multi('Tunnel', [(conc, mouth), (canopy, tube), (dark, hole)])


def vomitory():
    conc, dark = mat('KitConcrete', (0.55, 0.56, 0.57), 0.9), mat('KitDark', (0.03, 0.03, 0.035), 1.0)
    def frame(bm):
        box(bm, (0, 0, 2.35), (3.0, 1.5, 0.3))
        box(bm, (-1.35, 0, 1.1), (0.3, 1.5, 2.2))
        box(bm, (1.35, 0, 1.1), (0.3, 1.5, 2.2))
    def hole(bm):
        box(bm, (0, 0.55, 1.1), (2.4, 0.4, 2.2))
    return multi('Vomitory', [(conc, frame), (dark, hole)])


def stair():
    def b(bm):
        box(bm, (0, 0.5, 0.5), (1.0, 1.0, 1.0))
    def rail(bm):
        bar(bm, (0.5, 0.1, 1.0), (0.5, 0.1, 1.9), 0.02, 5)
    return multi('Stair', [(mat('KitStairs', (0.78, 0.78, 0.75), 0.85), b), (mat('KitRail', (0.85, 0.86, 0.88), 0.4, 0.5), rail)])


def corner_tower():
    conc, glass = mat('KitConcrete', (0.55, 0.56, 0.57), 0.9), mat('KitGlass', (0.16, 0.22, 0.3), 0.15, 0.3)
    def body(bm):
        box(bm, (0, 0, 0.5), (10, 8, 1.0))
    def windows(bm):
        for k in range(6):
            box(bm, (0, -4.02, (k + 0.6) / 6.5), (8.4, 0.05, 0.6 / 6.5))
    return multi('CornerTower', [(conc, body), (glass, windows)])


def scoreboard():
    frame, screen = mat('KitBoardFrame', (0.08, 0.08, 0.09), 0.5, 0.3), mat('KitScreen', (0.05, 0.12, 0.22), 0.2, 0, 1.2)
    def f(bm):
        box(bm, (0, 0.3, 4.0), (14.6, 0.6, 6.6))
        bar(bm, (-4, 0.6, 0), (-4, 0.6, 1.0), 0.25, 8)
        bar(bm, (4, 0.6, 0), (4, 0.6, 1.0), 0.25, 8)
    def s(bm):
        box(bm, (0, -0.02, 4.0), (14, 0.05, 6))
    return multi('Scoreboard', [(frame, f), (screen, s)])


def entrance():
    brick, glass, steelm = mat('KitBrick', (0.55, 0.3, 0.24), 0.9), mat('KitGlass', (0.16, 0.22, 0.3), 0.15, 0.3), steel()
    def body(bm):
        box(bm, (0, 0, 2.0), (10, 5, 4.0))
    def gates(bm):
        for i in range(5):
            box(bm, (-4 + i * 2, -2.52, 1.2), (1.4, 0.05, 2.2))
    def roof(bm):
        box(bm, (0, -0.6, 4.15), (11, 6.4, 0.3))
    return multi('Entrance', [(brick, body), (glass, gates), (steelm, roof)])


def facade():
    clad, rib = mat('KitCladding', (0.62, 0.64, 0.66), 0.7, 0.2), mat('KitRib', (0.45, 0.47, 0.5), 0.6, 0.3)
    def p(bm):
        box(bm, (0.5, 0.05, 0.5), (1.0, 0.1, 1.0))
    def r(bm):
        box(bm, (0.05, -0.02, 0.5), (0.08, 0.08, 1.0))
    return multi('Facade', [(clad, p), (rib, r)])


def main():
    fdlib.clear_scene()
    objs = [truss(), rafter(), column(), mast(), cable(), arch(), membrane(), *flood_tower(), *flood_pole(), *lamp_bar(),
            tunnel(), vomitory(), stair(), corner_tower(), scoreboard(), entrance(), facade()]
    total = 0
    for o in objs:
        t = fdlib.tri_count(o)
        total += t
        print(f'{o.name:18s} {t:6d} Dreiecke')
    print('gesamt', total)
    out = os.path.join(fdlib.REPO, 'apps', 'web', 'public', 'models', 'stadium_kit.glb')
    fdlib.select_only(objs)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=True,
                              export_normals=True, export_texcoords=False, export_materials='EXPORT', export_yup=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(fdlib.REPO, 'assets', 'blender', 'stadium_kit.blend'))
    if '--preview' in sys.argv:
        # Übersicht: Bauteile nebeneinander
        x = 0
        for o in objs:
            if o.name.endswith('Lamps'):
                continue
            dims = o.dimensions
            s = 1.0 if max(dims) > 3 else 4.0
            o.scale = (s, s, s)
            o.location = (x, 0, 0)
            for l in objs:
                if l.name == o.name + 'Lamps':
                    l.scale = o.scale
                    l.location = o.location
            x += max(dims.x * s, 4) + 4
        fdlib.setup_render((1600, 500), 16, (0.55, 0.6, 0.66))
        fdlib.camera((x / 2, -110, 30), (x / 2, 0, 12), lens=50)
        fdlib.render(os.path.join(os.environ.get('FD_PREVIEW_DIR', fdlib.REPO), 'stadium_kit_preview.png'))
    print('geschrieben:', out)


if __name__ == '__main__':
    main()
