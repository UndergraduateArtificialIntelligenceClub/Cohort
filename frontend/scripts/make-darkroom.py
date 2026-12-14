"""Draws the Darkroom theme's page art: a photographer's darkroom under the red safelight.

Prints hang drying from a line across the top, pegged on with wooden clips (a mountain lake, a portrait, a lone tree,
a skyline, the sun on the sea, a truss bridge), one of them still pale because it came out of the tray too soon. A
contact sheet lies at an angle on the bench in one corner and a developing tray with a print under the liquid sits in
the other. Everything is drawn in grey first and then lit by the safelight, which glows from the top left, so the
whole room is one red, the way it is in a real darkroom.

No pixel is brighter than MAX_LUM, so --ink-3 (#b39a92) keeps 4.5:1 on any part of it, and
public/skins/darkroom.css lays a darker veil over the middle of the page on top.

Writes frontend/public/skins/darkroom-wide.webp (computers), darkroom-tall.webp (phones) and darkroom-card.webp (the
shop card, 320 x 100 at twice that, under 10 KB). Same seed, same room. Needs numpy and Pillow.

    python3 frontend/scripts/make-darkroom.py
"""
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 5
# The brightest any pixel may be (relative luminance): --ink-3, #b39a92 (0.348), keeps 4.5:1 on 0.0373
MAX_LUM = 0.036
# The safelight's colour (linear light): deep red, a touch of orange
SAFELIGHT = np.array([1.0, 0.16, 0.1])


def scene(kind, w, h, rng):
    """One photograph in greys, 0 black to 255 white."""
    im = Image.new("L", (w, h), 200)
    d = ImageDraw.Draw(im)
    if kind == "lake":
        for y in range(h):
            d.line([(0, y), (w, y)], fill=int(225 - 60 * y / h))
        d.polygon([(0, h * 0.62), (w * 0.3, h * 0.25), (w * 0.52, h * 0.5), (w * 0.72, h * 0.3), (w, h * 0.6), (w, h * 0.65), (0, h * 0.65)], fill=95)
        d.polygon([(0, h * 0.65), (w * 0.25, h * 0.5), (w * 0.5, h * 0.66)], fill=60)
        d.rectangle([0, h * 0.65, w, h], fill=150)
        for i in range(6):
            y = h * (0.7 + i * 0.05)
            d.line([(w * 0.2, y), (w * 0.8, y)], fill=180, width=1)
    elif kind == "portrait":
        for y in range(h):
            d.line([(0, y), (w, y)], fill=int(205 - 30 * y / h))
        d.ellipse([w * 0.32, h * 0.18, w * 0.68, h * 0.56], fill=55)
        d.ellipse([w * 0.12, h * 0.6, w * 0.88, h * 1.3], fill=45)
        d.ellipse([w * 0.4, h * 0.25, w * 0.5, h * 0.4], fill=85)
    elif kind == "tree":
        for y in range(h):
            d.line([(0, y), (w, y)], fill=int(230 - 40 * y / h))
        d.rectangle([0, h * 0.72, w, h], fill=120)
        d.rectangle([w * 0.47, h * 0.45, w * 0.53, h * 0.74], fill=40)
        d.ellipse([w * 0.2, h * 0.14, w * 0.8, h * 0.58], fill=50)
        d.ellipse([w * 0.3, h * 0.2, w * 0.55, h * 0.36], fill=75)
    elif kind == "skyline":
        d.rectangle([0, 0, w, h], fill=215)
        x = 0.0
        while x < w:
            bw = w * (0.08 + rng.random() * 0.12)
            bh = h * (0.25 + rng.random() * 0.45)
            d.rectangle([x, h * 0.8 - bh, x + bw, h], fill=int(50 + rng.random() * 40))
            x += bw + 1
        d.rectangle([0, h * 0.8, w, h], fill=70)
    elif kind == "sun":
        for y in range(h):
            d.line([(0, y), (w, y)], fill=int(150 + 70 * (1 - abs(y / h - 0.55) * 2)))
        d.ellipse([w * 0.38, h * 0.28, w * 0.62, h * 0.48], fill=250)
        d.rectangle([0, h * 0.55, w, h], fill=90)
        for i in range(7):
            y = h * (0.58 + i * 0.055)
            ww = w * (0.12 - i * 0.012)
            d.line([(w * 0.5 - ww, y), (w * 0.5 + ww, y)], fill=235, width=2)
    elif kind == "bridge":
        for y in range(h):
            d.line([(0, y), (w, y)], fill=int(220 - 30 * y / h))
        d.rectangle([0, h * 0.7, w, h], fill=140)
        top, deck = h * 0.38, h * 0.52
        d.line([(0, deck), (w, deck)], fill=45, width=3)
        d.line([(0, top), (w, top)], fill=45, width=2)
        step = w / 7
        for i in range(8):
            x = i * step
            d.line([(x, top), (x + step / 2, deck)], fill=50, width=2)
            d.line([(x + step / 2, deck), (x + step, top)], fill=50, width=2)
        for x in (w * 0.2, w * 0.55, w * 0.88):
            d.rectangle([x - 3, deck, x + 3, h * 0.72], fill=55)
    # Soft, with film grain, so it reads as a photograph rather than a drawing
    im = im.filter(ImageFilter.GaussianBlur(max(1.0, w * 0.012)))
    grain = Image.effect_noise((w, h), 22)
    return Image.blend(im, grain, 0.12)


def print_card(kind, pw, ph, rng, faint=False):
    """A print with its white border, as an RGBA tile ready to rotate."""
    paper = Image.new("L", (pw, ph), 232)
    border = int(pw * 0.07)
    photo = scene(kind, pw - 2 * border, ph - int(border * 3.2), rng)
    if faint:
        # Pulled from the developer too soon: the picture's only just coming up
        photo = photo.point(lambda v: int(225 - (225 - v) * 0.22))
    paper.paste(photo, (border, border))
    return paper


def clip(d, x, y, s):
    d.rounded_rectangle([x - s * 0.012, y - s * 0.03, x + s * 0.012, y + s * 0.022], radius=s * 0.004, fill=150)
    d.line([(x, y - s * 0.03), (x, y + s * 0.022)], fill=110, width=max(1, int(s * 0.002)))


def contact_sheet(sw, sh, rng):
    sheet = Image.new("L", (sw, sh), 228)
    d = ImageDraw.Draw(sheet)
    cols, rows = 6, 5
    pad = sw * 0.04
    strip_h = (sh - 2 * pad) / rows
    for r in range(rows):
        y0 = pad + r * strip_h
        d.rectangle([pad, y0 + strip_h * 0.06, sw - pad, y0 + strip_h * 0.94], fill=30)
        fw = (sw - 2 * pad) / cols
        for c in range(cols):
            x0 = pad + c * fw
            g = int(80 + rng.random() * 120)
            fr = Image.effect_noise((max(2, int(fw * 0.8)), max(2, int(strip_h * 0.56))), 40).point(lambda v, g=g: int(g + (v - 128) * 0.6))
            fr = fr.filter(ImageFilter.GaussianBlur(fw * 0.08))
            sheet.paste(fr, (int(x0 + fw * 0.1), int(y0 + strip_h * 0.22)))
            for k in range(4):
                hx = x0 + fw * (0.1 + k * 0.24)
                d.rectangle([hx, y0 + strip_h * 0.09, hx + fw * 0.08, y0 + strip_h * 0.16], fill=190)
                d.rectangle([hx, y0 + strip_h * 0.84, hx + fw * 0.08, y0 + strip_h * 0.91], fill=190)
    return sheet


def paste_rot(canvas, shadow, tile, x, y, angle, s):
    """Pastes a grey tile at (x, y), turned by angle degrees, with a soft shadow under it on the shadow layer."""
    rot = tile.rotate(angle, resample=Image.BICUBIC, expand=True, fillcolor=0)
    mask = Image.new("L", tile.size, 255).rotate(angle, resample=Image.BICUBIC, expand=True, fillcolor=0)
    ox, oy = int(x - rot.width / 2), int(y)
    sh = mask.filter(ImageFilter.GaussianBlur(s * 0.012))
    shadow.paste(0, (ox + int(s * 0.008), oy + int(s * 0.014)), sh)
    canvas.paste(rot, (ox, oy), mask)


def render(w, h, tall):
    rng = np.random.default_rng(SEED)
    s = min(w, h) * (1.25 if tall else 1.0)
    canvas = Image.new("L", (w, h), 34)
    shadow = Image.new("L", (w, h), 255)
    d = ImageDraw.Draw(canvas)

    # The bench along the bottom, a little lighter than the wall
    bench = h * (0.8 if not tall else 0.84)
    d.rectangle([0, bench, w, h], fill=46)
    d.line([(0, bench), (w, bench)], fill=70, width=max(2, int(s * 0.003)))

    # The drying line, sagging a little, and the prints pegged to it
    y0, y1, sag = h * 0.07, h * 0.06, s * 0.03
    pts = [(x, y0 + (y1 - y0) * x / w + sag * 4 * (x / w) * (1 - x / w)) for x in np.linspace(0, w, 60)]
    d.line(pts, fill=120, width=max(2, int(s * 0.0025)))
    kinds = ["lake", "portrait", "tree", "skyline", "sun", "bridge", "lake", "tree"]
    n = 8 if not tall else 4
    pw, ph = int(s * 0.13), int(s * 0.165)
    faint_at = 5 if not tall else 2
    for i in range(n):
        x = w * (i + 0.5) / n + (rng.random() - 0.5) * w * 0.02
        ly = y0 + (y1 - y0) * x / w + sag * 4 * (x / w) * (1 - x / w)
        tile = print_card(kinds[i], pw, ph, rng, faint=(i == faint_at))
        paste_rot(canvas, shadow, tile, x, ly + s * 0.004, (rng.random() - 0.5) * 7, s)
        dd = ImageDraw.Draw(canvas)
        clip(dd, x - pw * 0.28, ly, s)
        clip(dd, x + pw * 0.28, ly, s)

    # The contact sheet on the bench, bottom left, and the developing tray, bottom right
    sheet = contact_sheet(int(s * 0.42), int(s * 0.3), rng)
    paste_rot(canvas, shadow, sheet, w * (0.12 if not tall else 0.2), h - s * 0.27, -9, s)
    tw, th = int(s * 0.36), int(s * 0.24)
    tray = Image.new("L", (tw, th), 70)
    td = ImageDraw.Draw(tray)
    lip = int(s * 0.012)
    td.rectangle([lip, lip, tw - lip, th - lip], fill=28)
    inner = print_card("portrait", int(tw * 0.62), int(th * 0.82), rng, faint=True)
    inner = inner.point(lambda v: int(v * 0.55))  # seen through the developer
    tray.paste(inner, (int(tw * 0.18), int(th * 0.09)))
    td.line([(lip * 2, th * 0.3), (tw - lip * 2, th * 0.22)], fill=80, width=max(1, int(s * 0.002)))
    paste_rot(canvas, shadow, tray, w * (0.86 if not tall else 0.78), h - s * 0.23, 6, s)

    # Grey in, red out: everything is lit by the safelight, strongest in the top left corner it hangs in
    albedo = (np.asarray(canvas).astype(np.float64) / 255) ** 2.2
    albedo *= (np.asarray(shadow).astype(np.float64) / 255 * 0.65 + 0.35)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    gx, gy = (0.06 * w, -0.05 * h)
    dist2 = ((xx - gx) / s) ** 2 + ((yy - gy) / s) ** 2
    light = 0.1 + 2.2 / (1.0 + dist2 / 0.2) ** 1.2
    img = albedo[..., None] * light[..., None] * SAFELIGHT[None, None, :]
    # A faint haze in the air around the lamp
    img += (0.02 / (1.0 + dist2 / 0.06))[..., None] * SAFELIGHT

    lum = img @ np.array([0.2126, 0.7152, 0.0722])
    img *= MAX_LUM / np.percentile(lum, 99.8)
    lum = img @ np.array([0.2126, 0.7152, 0.0722])
    img *= np.minimum(1.0, MAX_LUM / np.maximum(lum, 1e-6))[..., None]
    out = np.where(img <= 0.0031308, img * 12.92, 1.055 * np.power(np.clip(img, 0, None), 1 / 2.4) - 0.055)
    return Image.fromarray((np.clip(out, 0, 1) * 255).round().astype(np.uint8))


def save(im, name, quality, size=None):
    if size:
        im = im.resize(size, Image.LANCZOS)
    path = os.path.join(OUT, name)
    im.save(path, quality=quality, method=6)
    print(name, os.path.getsize(path) // 1024, "KB")


def main():
    wide = render(1920, 1080, False)
    save(wide, "darkroom-wide.webp", 72)
    # The card: three prints on the line
    save(wide.crop((0, 40, 960, 340)), "darkroom-card.webp", 60, (640, 200))
    save(render(1080, 1920, True), "darkroom-tall.webp", 72)


if __name__ == "__main__":
    main()
