"""Gesichtsatlas für die Kopfhüllen (Football Dynasty), 4 Varianten à 256x256.

Kanäle: R = Augenbrauen (Haarfarbe), G = Abdunklung (Augen, Mund, Nase), B = Bartschatten.
UV wie build_players.face_uv: u = 0.5 + x/0.17, v = (z + 0.035)/0.19 (oben = Stirn).
Aufruf: python3 scripts/blender/make_faces.py
"""
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'apps', 'web', 'public', 'models', 'faces.png')
S = 256
VARIANTS = [
    dict(eye_x=0.031, eye_z=0.098, brow=0.0050, brow_arch=0.004, brow_z=0.114, socket=0.42, mouth=0.021, smile=0.0, lid=0.55),
    dict(eye_x=0.032, eye_z=0.097, brow=0.0072, brow_arch=0.002, brow_z=0.112, socket=0.55, mouth=0.023, smile=0.25, lid=0.65),
    dict(eye_x=0.029, eye_z=0.099, brow=0.0038, brow_arch=0.006, brow_z=0.116, socket=0.35, mouth=0.019, smile=0.0, lid=0.5),
    dict(eye_x=0.033, eye_z=0.097, brow=0.0060, brow_arch=0.000, brow_z=0.111, socket=0.62, mouth=0.024, smile=0.35, lid=0.7),
]


def px(x, z):
    u = 0.5 + x / 0.17
    v = (z + 0.035) / 0.19
    return (u * S, (1 - v) * S)


def bx(a, b):
    return [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])]


def ell(d, x, z, rx, rz, val):
    a = px(x - rx, z + rz)
    b = px(x + rx, z - rz)
    d.ellipse(bx(a, b), fill=val)


def face(var):
    R = Image.new('L', (S, S), 0)
    G = Image.new('L', (S, S), 0)
    B = Image.new('L', (S, S), 0)
    dr, dg, db = ImageDraw.Draw(R), ImageDraw.Draw(G), ImageDraw.Draw(B)
    ex, ez = var['eye_x'], var['eye_z']
    # Bartschatten
    poly = []
    for (x, z) in [(-0.076, 0.112), (-0.066, 0.112), (-0.062, 0.078), (-0.04, 0.066), (-0.03, 0.058), (0, 0.062),
                   (0.03, 0.058), (0.04, 0.066), (0.062, 0.078), (0.066, 0.112), (0.076, 0.112), (0.076, -0.04), (-0.076, -0.04)]:
        poly.append(px(x, z))
    db.polygon(poly, fill=210)
    ell(db, 0, 0.041, 0.026, 0.008, 0)   # Lippen frei
    # Augenhöhlen
    for s in (-1, 1):
        ell(dg, s * ex, ez - 0.001, 0.019, 0.012, int(255 * var['socket'] * 0.6))
    Gs = G.filter(ImageFilter.GaussianBlur(5))
    dg = ImageDraw.Draw(Gs)
    for s in (-1, 1):
        ell(dg, s * ex, ez, 0.010, 0.0045, int(255 * 0.25))                  # Lidspalte
        ell(dg, s * ex, ez, 0.0045, 0.0045, int(255 * 0.88))                 # Iris
        a = px(s * ex - 0.011, ez + 0.003)
        b = px(s * ex + 0.011, ez + 0.009)
        dg.arc(bx(a, b), 200, 340, fill=int(255 * var['lid']), width=2)        # Oberlid
        # Brauen
        x0, x1 = s * 0.011, s * 0.051
        pts = []
        for i in range(9):
            t = i / 8
            x = x0 + (x1 - x0) * t
            z = var['brow_z'] + var['brow_arch'] * (1 - (2 * t - 0.8) ** 2) - 0.003 * t
            pts.append(px(x, z))
        w = max(2, int(var['brow'] / 0.17 * S))
        dr.line(pts, fill=255, width=w, joint='curve')
        # Nasenlöcher
        ell(dg, s * 0.0085, 0.064, 0.0038, 0.0025, int(255 * 0.55))
        if var['smile']:
            dg.arc(bx(px(s * 0.045 - 0.02, 0.075), px(s * 0.045 + 0.02, 0.035)), 90 if s < 0 else 0, 180 if s < 0 else 90,
                   fill=int(255 * var['smile']), width=2)
    # Mund
    m = var['mouth']
    dg.line([px(-m, 0.042), px(-m * 0.4, 0.0405), px(m * 0.4, 0.0405), px(m, 0.042)], fill=int(255 * 0.62), width=2)
    ell(dg, 0, 0.034, m * 0.6, 0.0035, int(255 * 0.18))
    Gs = Gs.filter(ImageFilter.GaussianBlur(0.8))
    R = R.filter(ImageFilter.GaussianBlur(1.0))
    B = B.filter(ImageFilter.GaussianBlur(6))
    ImageDraw.Draw(B).rectangle([0, 0, 3, S], fill=0)
    ImageDraw.Draw(B).rectangle([S - 4, 0, S, S], fill=0)
    return Image.merge('RGB', (R, Gs, B))


def main():
    atlas = Image.new('RGB', (S * len(VARIANTS), S), 0)
    for i, v in enumerate(VARIANTS):
        atlas.paste(face(v), (i * S, 0))
    atlas.save(OUT)
    print('geschrieben', os.path.abspath(OUT))


if __name__ == '__main__':
    main()
