"""Football Dynasty – Zuschauer für die 3D-Tribünen (Blender, headless).

Aufruf:   /opt/bl/venv/bin/python scripts/blender/build_fans.py [--preview]
Ausgabe:  apps/web/public/models/fans.glb  (+ assets/blender/fans.blend, Vorschau fans_preview.png)

Vier Detailstufen mit gleicher Bedeutung der Ecken:
  Fan_LOD0  nah (Einlauf, Seitenfahrt):  Kopf, Haare, Hals, Rumpf, Ober-/Unterarme, Hände, Ober-/Unterschenkel, Schuhe
  Fan_LOD1  mittel (Fernsehkamera):      dieselben Teile vereinfacht, Haarkappe, Ober-/Unterarm (≈ 230 Dreiecke)
  Fan_LOD2  weit (Gegenseite):           Block-Hose, Rumpf (sechseckig), Kopf, Arme, Requisiten (≈ 80 Dreiecke)
  Fan_LOD3  sehr weit (Totale):          Unterkörper-Block, Rumpf, Kopf, Requisiten (≈ 26 Dreiecke)
Grundform = sitzend; Formschlüssel „Stand“ (glTF-Morph-Target) = stehend. Die Web-Ansicht zeichnet alle Fans als
Instanzen und mischt Sitzen/Stehen je Fan im Vertex-Shader (Aufstehen bei Toren, Ultras stehen immer).
Blickrichtung −Y (zum Spielfeld; nach glTF-Export +Z), Ursprung = Boden unter den Füßen.

Vertexfarbe (COLOR_0):
  R  Körperteil: 0,0 Trikot · 0,25 Haut · 0,5 Hose · 0,75 Haare · 0,9 Schuhe · 1,0 Requisit
  G  Arm: 0 = kein Arm · 0,5 = linker Arm · 1,0 = rechter Arm (Drehung um die Schulter im Shader)
  B  Requisit: 0 = Körper · 0,5 = Schal (über dem Kopf zwischen den Händen) · 1,0 = Choreo-Karte (über dem Kopf)
Schulterhöhe (Drehpunkt der Arme): sitzend 1,05 m, stehend 1,42 m; Schulterabstand ±0,2 m.
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fdlib  # noqa: E402

SHOULDER = {'Sit': 1.05, 'Stand': 1.42}
HIP = {'Sit': 0.47, 'Stand': 0.92}
PART = {'shirt': 0.0, 'skin': 0.25, 'pants': 0.5, 'hair': 0.75, 'shoe': 0.9, 'prop': 1.0}


def frame(d):
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized()
    return u, d.cross(u).normalized()


def prism(bm, a, b, ra, rb, seg, ell=(1.0, 1.0), caps=True, phase=0.0):
    """Schlanker Körper ohne Rundungen: zwei Ringe, optional Deckel."""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    u, v = frame(d)
    rings = []
    for c, r in ((a, ra), (b, rb)):
        rings.append([bm.verts.new(c + u * math.cos(2 * math.pi * j / seg + phase) * r * ell[0] + v * math.sin(2 * math.pi * j / seg + phase) * r * ell[1]) for j in range(seg)])
    for j in range(seg):
        bm.faces.new((rings[0][j], rings[0][(j + 1) % seg], rings[1][(j + 1) % seg], rings[1][j]))
    if caps:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[1])


def body(bm, pts, seg, ell=(1.0, 1.0)):
    """Rumpf aus Ringen (z, rx, ry, y) von unten nach oben."""
    rings = []
    for (z, rx, ry, y) in pts:
        rings.append([bm.verts.new((rx * math.cos(2 * math.pi * j / seg + math.pi / seg), y + ry * math.sin(2 * math.pi * j / seg + math.pi / seg), z)) for j in range(seg)])
    for i in range(len(rings) - 1):
        for j in range(seg):
            bm.faces.new((rings[i][j], rings[i][(j + 1) % seg], rings[i + 1][(j + 1) % seg], rings[i + 1][j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def blob(bm, c, r, seg, rings):
    res = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(c)) @ Matrix.Diagonal((r[0], r[1], r[2], 1)), verts=res['verts'])


def quad(bm, c, w, h):
    x0, x1, z0, z1 = c[0] - w / 2, c[0] + w / 2, c[2] - h / 2, c[2] + h / 2
    vs = [bm.verts.new((x0, c[1], z0)), bm.verts.new((x1, c[1], z0)), bm.verts.new((x1, c[1], z1)), bm.verts.new((x0, c[1], z1))]
    bm.faces.new(vs)


class Builder:
    def __init__(self):
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.float_color.new('Col')  # linear: Werte unverändert exportiert

    def add(self, fn, part, arm=0.0, prop=0.0):
        before = set(self.bm.faces)
        fn(self.bm)
        c = (PART[part], arm, prop, 1.0)
        for f in self.bm.faces:
            if f not in before:
                for l in f.loops:
                    l[self.col] = c


def build(pose, lod):
    """Gleiche Aufrufreihenfolge für beide Haltungen ⇒ gleiche Topologie (Formschlüssel)."""
    b = Builder()
    hi = lod == 0
    sz, hip = SHOULDER[pose], HIP[pose]
    sit = pose == 'Sit'
    if lod == 2:
        return build_far(b, pose, sz, hip, sit)
    if lod == 3:
        return build_tiny(b, pose, sz, hip, sit)
    # Beine: Oberschenkel (sitzend nach vorn), Unterschenkel, Schuhe (mittlere Stufe: Füße verdeckt die Reihe davor)
    for x in (-0.1, 0.1):
        knee = (x, -0.44, hip + 0.03) if sit else (x, -0.04, 0.5)
        foot = (x, -0.47, 0.08) if sit else (x, -0.02, 0.08)
        b.add(lambda bm, x=x, knee=knee: prism(bm, (x, 0.02, hip), knee, 0.09, 0.07, 6 if hi else 5), 'pants')
        b.add(lambda bm, knee=knee, foot=foot: prism(bm, knee, foot, 0.065, 0.05, 6 if hi else 4), 'pants')
        if hi:
            b.add(lambda bm, foot=foot, x=x: prism(bm, (x, foot[1] + 0.06, 0.04), (x, foot[1] - 0.14, 0.04), 0.05, 0.045, 5, ell=(1.0, 0.75)), 'shoe')
    # Rumpf (Trikot/Jacke): Hüfte – Taille – Brust – breite Schultern; genug Tiefe, damit er von schräg nicht flach wirkt
    if hi:
        b.add(lambda bm: body(bm, [(hip - 0.02, 0.17, 0.12, 0.0), (hip + 0.22, 0.16, 0.115, 0.0), (sz - 0.18, 0.2, 0.13, -0.01), (sz, 0.215, 0.115, 0.0), (sz + 0.05, 0.085, 0.065, 0.0)], 8), 'shirt')
    else:
        b.add(lambda bm: body(bm, [(hip - 0.02, 0.17, 0.12, 0.0), (hip + 0.2, 0.16, 0.115, 0.0), (sz - 0.12, 0.205, 0.13, -0.01), (sz + 0.01, 0.215, 0.11, 0.0), (sz + 0.06, 0.09, 0.07, 0.0)], 6), 'shirt')
    # Hals, Kopf, Haare (Haarkappe hebt den Kopf auch aus der Ferne vom Rumpf ab)
    if hi:
        b.add(lambda bm: prism(bm, (0, 0, sz), (0, 0, sz + 0.12), 0.05, 0.05, 6, caps=False), 'skin')
        b.add(lambda bm: blob(bm, (0, -0.01, sz + 0.23), (0.1, 0.11, 0.125), 10, 7), 'skin')
        b.add(lambda bm: blob(bm, (0, 0.015, sz + 0.275), (0.105, 0.112, 0.088), 10, 5), 'hair')
    else:
        b.add(lambda bm: blob(bm, (0, -0.01, sz + 0.2), (0.105, 0.115, 0.13), 6, 4), 'skin')
        b.add(lambda bm: blob(bm, (0, 0.02, sz + 0.25), (0.108, 0.114, 0.075), 6, 3), 'hair')
    # Arme: Oberarm (Ärmel) und Unterarm (Haut), hängend, leicht nach vorn (starr, gedreht um die Schulter)
    for x, arm in ((0.22, 0.5), (-0.22, 1.0)):
        sh = (x, 0.0, sz - 0.04)
        el = (x * 1.06, -0.07, sz - 0.33)
        wr = (x * 1.02, -0.2 if sit else -0.12, sz - 0.6)
        if hi:
            b.add(lambda bm, sh=sh, el=el: prism(bm, sh, el, 0.058, 0.05, 6), 'shirt', arm)
            b.add(lambda bm, el=el, wr=wr: prism(bm, el, wr, 0.046, 0.038, 6), 'skin', arm)
            b.add(lambda bm, wr=wr: blob(bm, wr, (0.042, 0.042, 0.05), 6, 4), 'skin', arm)
        else:
            b.add(lambda bm, sh=sh, el=el: prism(bm, sh, el, 0.06, 0.052, 4, phase=math.pi / 4), 'shirt', arm)
            b.add(lambda bm, el=el, wr=wr: prism(bm, el, wr, 0.048, 0.04, 4, phase=math.pi / 4), 'skin', arm)
    # Requisiten (in Ruhe unsichtbar; der Shader hebt sie über den Kopf): Schal zwischen den Händen, Karte
    b.add(lambda bm: quad(bm, (0, -0.1, sz + 0.55), 0.62, 0.16), 'prop', 0.0, 0.5)
    b.add(lambda bm: quad(bm, (0, -0.12, sz + 0.5), 0.5, 0.42), 'prop', 0.0, 1.0)
    return b


def build_far(b, pose, sz, hip, sit):
    """Weit entfernt (Totale, Gegengerade): gleiche Teile/Farbcodes, minimale Ringe, keine Deckel wo verdeckt."""
    # Beine als ein Block (sitzend nach vorn geklappt)
    knee = (0, -0.44, hip + 0.03) if sit else (0, -0.04, 0.5)
    foot = (0, -0.47, 0.06) if sit else (0, -0.02, 0.06)
    b.add(lambda bm: prism(bm, (0, 0.02, hip), knee, 0.16, 0.13, 4, ell=(1.0, 0.55), caps=False, phase=math.pi / 4), 'pants')
    b.add(lambda bm: prism(bm, knee, foot, 0.13, 0.1, 4, ell=(1.0, 0.5), caps=False, phase=math.pi / 4), 'pants')
    # Rumpf: Hüfte – Brust – Schultern (sechseckig: von schräg noch körperhaft)
    b.add(lambda bm: body(bm, [(hip - 0.02, 0.17, 0.12, 0.0), (sz - 0.1, 0.205, 0.13, -0.01), (sz + 0.04, 0.2, 0.1, 0.0)], 6), 'shirt')
    # Kopf; Haare färbt der Shader am Oberkopf
    b.add(lambda bm: blob(bm, (0, -0.01, sz + 0.2), (0.11, 0.115, 0.14), 5, 3), 'skin')
    # Arme ohne Deckel
    for x, arm in ((0.22, 0.5), (-0.22, 1.0)):
        sh = (x, 0.0, sz - 0.04)
        wr = (x * 1.02, -0.2 if sit else -0.12, sz - 0.6)
        b.add(lambda bm, sh=sh, wr=wr: prism(bm, sh, wr, 0.065, 0.05, 4, caps=False, phase=math.pi / 4), 'shirt', arm)
    b.add(lambda bm: quad(bm, (0, -0.1, sz + 0.55), 0.62, 0.16), 'prop', 0.0, 0.5)
    b.add(lambda bm: quad(bm, (0, -0.12, sz + 0.5), 0.5, 0.42), 'prop', 0.0, 1.0)
    return b


def build_tiny(b, pose, sz, hip, sit):
    """Sehr weit (Luftbild, wenige Bildpunkte je Fan): Rumpf, Kopf, Schal/Karte – Arme und Beine nicht mehr sichtbar."""
    # Unterkörper als breiter Block (deckt Sitz und Beine ab – sonst scheint die Sitzfarbe durch)
    low = (0, -0.3, 0.1) if sit else (0, -0.04, 0.1)
    b.add(lambda bm: prism(bm, low, (0, -0.02, hip), 0.24, 0.22, 4, ell=(1.0, 0.8), caps=False, phase=math.pi / 4), 'pants')
    b.add(lambda bm: prism(bm, (0, 0.0, hip - 0.02), (0, 0.0, sz + 0.04), 0.25, 0.27, 4, ell=(1.0, 0.55), caps=False, phase=math.pi / 4), 'shirt')
    b.add(lambda bm: blob(bm, (0, -0.01, sz + 0.19), (0.11, 0.11, 0.15), 3, 2), 'skin')
    b.add(lambda bm: quad(bm, (0, -0.1, sz + 0.55), 0.62, 0.16), 'prop', 0.0, 0.5)
    b.add(lambda bm: quad(bm, (0, -0.12, sz + 0.5), 0.5, 0.42), 'prop', 0.0, 1.0)
    return b


def fan(lod):
    sit, stand = build('Sit', lod), build('Stand', lod)
    stand_co = [v.co.copy() for v in stand.bm.verts]
    stand.bm.free()
    o = fdlib.mesh_obj(f'Fan_LOD{lod}', sit.bm)
    assert len(o.data.vertices) == len(stand_co), 'Topologie Sitzen/Stehen verschieden'
    o.shape_key_add(name='Basis')
    sk = o.shape_key_add(name='Stand')
    for i, co in enumerate(stand_co):
        sk.data[i].co = co
    o.data.materials.append(fdlib.flat_mat('Fan', (1, 1, 1), 0.8))
    ca = o.data.color_attributes
    ca.active_color = ca['Col']
    ca.render_color_index = ca.find('Col')
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def main():
    fdlib.clear_scene()
    objs = [fan(0), fan(1), fan(2), fan(3)]
    for o in objs:
        print(f'{o.name:10s} {fdlib.tri_count(o):5d} Dreiecke {len(o.data.vertices):5d} Ecken')
    out = os.path.join(fdlib.REPO, 'apps', 'web', 'public', 'models', 'fans.glb')
    fdlib.select_only(objs)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=False, export_normals=True,
                              export_texcoords=False, export_materials='EXPORT', export_yup=True, export_morph=True,
                              export_morph_normal=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(fdlib.REPO, 'assets', 'blender', 'fans.blend'))
    if '--preview' in sys.argv:
        # Vorschau: je Detailstufe sitzend und stehend
        import copy
        shown = []
        for i, o in enumerate(objs):
            for k, stand in enumerate((0.0, 1.0)):
                c = o.copy(); c.data = o.data.copy(); fdlib.link(c)
                c.data.shape_keys.key_blocks['Stand'].value = stand
                c.location = ((i * 2 + k) * 0.9, 0, 0)
                shown.append(c)
            o.hide_render = True
        fdlib.setup_render((900, 450), 16, (0.55, 0.6, 0.66))
        fdlib.camera((1.35, -4.2, 1.3), (1.35, 0, 0.8), lens=40)
        fdlib.render(os.path.join(os.environ.get('FD_PREVIEW_DIR', fdlib.REPO), 'fans_preview.png'))
    print('geschrieben:', out)


if __name__ == '__main__':
    main()
