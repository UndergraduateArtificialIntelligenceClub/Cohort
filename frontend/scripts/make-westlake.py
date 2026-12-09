"""Draws the West Lake theme's page art: a misty lake in the rain, painted like a Chinese ink landscape.

Layers of peaks fade into mist the farther they are, each one paler and bluer, with crisp ridges and bases that
dissolve into fog, the way shan shui paintings show distance. A pagoda stands on a far hill. A line of trees runs
along the far shore, and a pavilion with upturned eaves stands out in the lake on its causeway, mirrored in the
water. Lotus leaves float in the front with a couple of pink flowers, rain rings spread on the water, and a branch of
soft, out-of-focus leaves hangs into the top of the picture, as if you were looking out from under a tree.

Writes frontend/public/skins/westlake-wide.webp (computers), westlake-tall.webp (phones) and westlake-thumb.webp (the
shop card, under 10 KB). Only public/skins/westlake.css (fetched only by people wearing the theme) and the West Lake
shop card use them, so nobody else downloads them. Same seed, same picture: change the seed or the numbers below and
run it again. Needs numpy, scipy and Pillow.

    python3 frontend/scripts/make-westlake.py
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, map_coordinates

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 12
# Shapes are drawn this many times bigger, then shrunk, so their edges stay smooth
SS = 2


def hexrgb(h):
    return np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], dtype=np.float64) / 255


def smoothstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def over(img, color, alpha):
    """Paint color over img with alpha (a 2D mask, or a number)."""
    alpha = np.asarray(alpha, dtype=np.float64)
    if alpha.ndim == 2:
        alpha = alpha[..., None]
    color = np.asarray(color, dtype=np.float64)
    return img * (1 - alpha) + color * alpha


class Noise:
    def __init__(self, rng, n=64):
        self.grids = [rng.random((n, n)) for _ in range(8)]
        self.n = n

    def sample(self, i, x, y):
        return map_coordinates(self.grids[i], [y % self.n, x % self.n], order=3, mode="grid-wrap")

    def fbm(self, x, y, octaves=5, gain=0.5):
        out, amp, freq, total = np.zeros_like(x), 1.0, 1.0, 0.0
        for i in range(octaves):
            out += amp * self.sample(i, x * freq + i * 13.7, y * freq - i * 7.3)
            total += amp
            amp *= gain
            freq *= 2.02
        return out / total


def ridge_line(noise, xs, base, amp, scale, seed, sharp=1.0, trees=0.0):
    """A mountain ridge: broad swells with sharp peaks (folded noise), and for near hills, small bumps of tree
    canopy along the top."""
    x = xs * scale
    y = np.full_like(x, seed * 3.1)
    broad = noise.fbm(x * 0.35, y, 3)
    peaks = 1 - np.abs(noise.fbm(x, y + 5.5, 5) * 2 - 1)
    shape = broad * 0.55 + peaks ** (1 + sharp) * 0.75
    line = base - amp * (shape - 0.35)
    if trees:
        line -= trees * noise.fbm(x * 14, y + 9.1, 3) ** 2
    return line


def roof(draw, cx, y0, half, lift, rise, thick, color):
    """A Chinese roof seen side on: a curved eave whose tips sweep up, rising to the ridge in the middle."""
    pts_bottom, pts_top = [], []
    for i in range(41):
        t = -1 + i / 20
        a = abs(t)
        pts_bottom.append((cx + t * half, y0 - lift * a**3))
    for i in range(41):
        t = 1 - i / 20
        a = abs(t)
        pts_top.append((cx + t * half * 0.96, y0 - lift * a**3 - thick - rise * (1 - a) ** 1.5))
    draw.polygon(pts_bottom + pts_top, fill=color)


def pavilion(size, s, cx, base):
    """The lake pavilion: a platform on the water, slender posts and a railing, and two tiers of upturned roof with a
    finial, like the ones on West Lake. Returns its mask, drawn SS times bigger."""
    w, h = size
    im = Image.new("L", (w * SS, h * SS), 0)
    d = ImageDraw.Draw(im)
    s, cx, base = s * SS, cx * SS, base * SS
    # Causeway running off to the left, and the platform
    d.rectangle([cx - 2.6 * s, base - 0.035 * s, cx + 0.75 * s, base], fill=200)
    for k in range(9):
        px = cx - 2.5 * s + k * 0.33 * s
        d.rectangle([px, base - 0.09 * s, px + 0.015 * s, base - 0.035 * s], fill=170)
    d.rectangle([cx - 2.6 * s, base - 0.095 * s, cx - 0.62 * s, base - 0.085 * s], fill=170)
    d.rectangle([cx - 0.72 * s, base - 0.06 * s, cx + 0.72 * s, base], fill=255)
    y0 = base - 0.52 * s
    # Posts and railing
    for px in (-0.46, -0.16, 0.16, 0.46):
        x = cx + px * s
        d.rectangle([x - 0.018 * s, y0, x + 0.018 * s, base - 0.05 * s], fill=255)
    d.rectangle([cx - 0.48 * s, base - 0.2 * s, cx + 0.48 * s, base - 0.18 * s], fill=235)
    d.rectangle([cx - 0.48 * s, base - 0.14 * s, cx + 0.48 * s, base - 0.13 * s], fill=200)
    # Lower roof, the drum between the tiers, the upper roof and the finial
    roof(d, cx, y0, 0.78 * s, 0.13 * s, 0.17 * s, 0.035 * s, 255)
    d.rectangle([cx - 0.24 * s, y0 - 0.33 * s, cx + 0.24 * s, y0 - 0.15 * s], fill=255)
    y1 = y0 - 0.3 * s
    roof(d, cx, y1, 0.5 * s, 0.1 * s, 0.16 * s, 0.03 * s, 255)
    d.rectangle([cx - 0.012 * s, y1 - 0.33 * s, cx + 0.012 * s, y1 - 0.15 * s], fill=255)
    d.ellipse([cx - 0.035 * s, y1 - 0.31 * s, cx + 0.035 * s, y1 - 0.24 * s], fill=255)
    return np.asarray(im.resize((w, h), Image.LANCZOS), dtype=np.float64) / 255


def pagoda(size, s, cx, base):
    """A tall pagoda on a far hill: seven tiers, each a little narrower, each with its own small upturned roof."""
    w, h = size
    im = Image.new("L", (w * SS, h * SS), 0)
    d = ImageDraw.Draw(im)
    s, cx, base = s * SS, cx * SS, base * SS
    y = base
    width = 0.2 * s
    tier = 0.12 * s
    for _ in range(7):
        d.rectangle([cx - width * 0.62, y - tier, cx + width * 0.62, y], fill=255)
        roof(d, cx, y - tier * 0.78, width, 0.03 * s, 0.035 * s, 0.014 * s, 255)
        y -= tier
        width *= 0.86
        tier *= 0.93
    d.rectangle([cx - 0.008 * s, y - 0.14 * s, cx + 0.008 * s, y + 0.01 * s], fill=255)
    return np.asarray(im.resize((w, h), Image.LANCZOS), dtype=np.float64) / 255


def lotus(size, leaves, rng):
    """Lotus leaves seen at a low angle, so flattened ovals with gently wavy edges: muted jade, a waxy sheen toward the
    sky, pale veins running out from a darker middle, and a deeper rim. Returns (color, alpha)."""
    w, h = size
    col = np.zeros((h, w, 3))
    alpha = np.zeros((h, w))
    deep, mid, light, sheen = hexrgb("#3a6450"), hexrgb("#4c7d5d"), hexrgb("#8fb79a"), hexrgb("#c9dccd")
    for cx, cy, r, tilt in leaves:
        ry = r * (0.3 + 0.22 * tilt)
        x0, x1 = int(max(0, cx - r * 1.2)), int(min(w, cx + r * 1.2))
        y0, y1 = int(max(0, cy - ry * 1.3)), int(min(h, cy + ry * 1.3))
        if x0 >= x1 or y0 >= y1:
            continue
        ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float64)
        dx, dy = (xs - cx) / r, (ys - cy) / ry
        theta = np.arctan2(dy, dx)
        edge = 1 + 0.035 * np.sin(theta * 7 + cx) + 0.02 * np.sin(theta * 13 + cy)
        dist = np.sqrt(dx * dx + dy * dy) / edge
        m = smoothstep(1.0, 0.95, dist)
        veins = np.abs(np.cos(theta * 10 + cx * 0.013)) ** 24 * smoothstep(0.08, 0.5, dist) * (1 - smoothstep(0.85, 1, dist))
        shade = np.clip(0.55 - dy * 0.4 + (rng.random() - 0.5) * 0.25, 0, 1)
        leaf = deep * (1 - shade[..., None]) + mid * shade[..., None]
        leaf = leaf + (light - leaf) * (veins * 0.28)[..., None]
        # Waxy sheen on the far half, where the leaf faces the bright sky
        glint = np.exp(-(((dx + 0.15) / 0.55) ** 2 + ((dy + 0.45) / 0.35) ** 2)) * 0.35
        leaf = leaf + (sheen - leaf) * glint[..., None]
        leaf = leaf * (1 - 0.18 * np.exp(-dist * dist / 0.01))[..., None]
        leaf = leaf * (1 - smoothstep(0.8, 1.0, dist) * 0.22)[..., None]
        c, a = col[y0:y1, x0:x1], alpha[y0:y1, x0:x1]
        col[y0:y1, x0:x1] = c * (1 - m[..., None]) + leaf * m[..., None]
        alpha[y0:y1, x0:x1] = np.maximum(a, m)
    return col, alpha


def willow(size, anchor, reach, strands, rng):
    """Weeping willow, the tree all along West Lake's shores: a dark bough reaching in from the top corner, with long
    thin strands hanging from it, each lined with narrow leaves that point down. Drawn sharp, then softened a little,
    since it's close to you. Returns (color, alpha)."""
    w, h = size
    im = Image.new("RGBA", (w * SS, h * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    short = min(w, h)
    bark = (74, 84, 72, 255)
    ax, ay = anchor
    ex, ey = anchor[0] + reach[0], anchor[1] + reach[1]
    bough = []
    for i in range(41):
        t = i / 40
        # Rising a little out of the corner, then bending down under its own weight
        bough.append((ax + (ex - ax) * t, ay + (ey - ay) * t * t - math.sin(t * math.pi) * short * 0.05))
    for i in range(40):
        d.line([(bough[i][0] * SS, bough[i][1] * SS), (bough[i + 1][0] * SS, bough[i + 1][1] * SS)], fill=bark,
               width=max(2, int(short * 0.024 * SS * (1 - i / 46))))
    # Side twigs, so the strands hang from several places instead of one straight line
    for _ in range(7):
        i = int(rng.uniform(6, 38))
        bx, by = bough[i]
        tx = bx + (ex - ax) * rng.uniform(0.08, 0.2)
        ty = by + short * rng.uniform(0.02, 0.07)
        twig = [(bx + (tx - bx) * u, by + (ty - by) * u * u) for u in (j / 12 for j in range(13))]
        d.line([(x * SS, y * SS) for x, y in twig], fill=bark, width=max(1, int(short * 0.006 * SS)))
        bough.append(twig[-1])
        bough.append(twig[6])
    greens = [(118, 156, 86), (100, 142, 78), (140, 172, 100), (90, 130, 74), (160, 186, 112)]
    order = sorted(range(strands), key=lambda _: rng.random())
    for k in order:
        i = int(rng.integers(4, len(bough)))
        t = min(1.0, i / 40)
        sx, sy = bough[i]
        length = short * rng.uniform(0.12, 0.42) * (0.6 + 0.6 * t)
        sway = rng.uniform(-0.05, 0.05) * short
        pts = []
        for j in range(31):
            u = j / 30
            pts.append((sx + sway * u * u + math.sin(u * 3 + k) * short * 0.004, sy + length * u))
        for j in range(30):
            d.line([(pts[j][0] * SS, pts[j][1] * SS), (pts[j + 1][0] * SS, pts[j + 1][1] * SS)],
                   fill=(92, 112, 80, 255), width=max(1, int(SS * short / 1080)))
        c = greens[int(rng.integers(len(greens)))]
        # Narrow leaves along the strand, alternating sides, hanging down and out
        for j in range(3, 31, 2):
            px, py = pts[j]
            side = 1 if j % 4 == 1 else -1
            la = math.pi / 2 - side * rng.uniform(0.25, 0.7)
            rl = short * rng.uniform(0.009, 0.016)
            cj = tuple(min(255, max(0, int(v + rng.normal(0, 10)))) for v in c)
            poly = []
            for q in range(12):
                a = q / 12 * 2 * math.pi
                lx, ly = math.cos(a) * rl, math.sin(a) * rl * 0.22
                poly.append(((px + lx * math.cos(la) - ly * math.sin(la) + math.cos(la) * rl) * SS,
                             (py + lx * math.sin(la) + ly * math.cos(la) + math.sin(la) * rl) * SS))
            d.polygon(poly, fill=cj + (255,))
    arr = np.asarray(im.resize((w, h), Image.LANCZOS), dtype=np.float64) / 255
    rgb, a = arr[..., :3], arr[..., 3]
    blur = 0.9 * short / 1080
    a_b = gaussian_filter(a, blur)
    rgb_b = np.stack([gaussian_filter(rgb[..., c] * a, blur) for c in range(3)], -1) / np.maximum(a_b, 1e-4)[..., None]
    return rgb_b, a_b


def lotus_flowers(size, flowers):
    """Lotus flowers: pointed petals, pale at the base and pink at the tips, the back ones deeper, opening around a
    small yellow middle, on a stem down to the water. Returns (color, alpha)."""
    w, h = size
    im = Image.new("RGBA", (w * SS, h * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for cx, cy, r in flowers:
        cx, cy, r = cx * SS, cy * SS, r * SS
        d.line([(cx, cy + r * 0.3), (cx + r * 0.15, cy + r * 3.2)], fill=(74, 110, 72, 255), width=max(2, int(r * 0.09)))

        def petal(ang, length, width, fill):
            pts = []
            for q in range(25):
                t = q / 24
                # Teardrop: widest a third of the way out, coming to a point
                wd = width * math.sin(math.pi * t) ** 0.8 * (1 - 0.35 * t)
                pts.append((t * length, wd))
            pts += [(x, -y) for x, y in reversed(pts)]
            ca, sa = math.cos(ang), math.sin(ang)
            d.polygon([(cx + x * ca - y * sa, cy + x * sa + y * ca) for x, y in pts], fill=fill)

        for ang in (-2.5, -0.64, -1.95, -1.2):
            petal(ang, r * 1.05, r * 0.3, (214, 128, 152, 255))
        d.ellipse([cx - r * 0.18, cy - r * 0.32, cx + r * 0.18, cy - r * 0.05], fill=(232, 196, 96, 255))
        for ang, fill in ((-2.85, (238, 176, 192, 255)), (-0.3, (238, 176, 192, 255)), (-2.2, (246, 206, 216, 255)),
                          (-0.95, (246, 206, 216, 255)), (-1.57, (250, 226, 232, 255))):
            petal(ang, r * 0.95, r * 0.27, fill)
    arr = np.asarray(im.resize((w, h), Image.LANCZOS), dtype=np.float64) / 255
    return arr[..., :3], arr[..., 3]


def render(w, h, tall):
    rng = np.random.default_rng(SEED)
    noise = Noise(rng)
    short = min(w, h)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    v = ys / h
    xn = xs[0] / short  # x across the picture, in short-sides
    horizon = (0.53 if tall else 0.6) * h

    # The sky: low grey rain clouds at the top, opening to bright mist toward the horizon
    sky = over(np.zeros((h, w, 3)) + hexrgb("#e9eeea"), hexrgb("#9aa6a1"), smoothstep(0.5, 0.0, v) ** 1.4)
    clouds = noise.fbm(xs / short * 2.2, ys / short * 5.0, 6)
    cloud_mask = smoothstep(0.45, 0.75, clouds) * smoothstep(0.42, 0.05, v)
    img = over(sky, hexrgb("#76847f"), cloud_mask * 0.65)
    img = over(img, hexrgb("#f1f4f0"), smoothstep(0.35, 0.65, noise.fbm(xs / short * 1.4 + 3, ys / short * 3.2, 5)) * smoothstep(0.12, 0.4, v) * 0.35)

    # Layers of peaks, farthest first: each paler and bluer (mist in between), with sharp ridges and bases that
    # dissolve into fog
    layers = [
        # base (fraction above the horizon), height, scale, color, fog depth, sharpness, trees
        (0.24, 0.3, 0.9, "#bdcac7", 0.16, 2.2, 0.0),
        (0.16, 0.24, 1.4, "#a1b5ae", 0.13, 1.8, 0.0),
        (0.09, 0.17, 2.1, "#7c9a8a", 0.1, 1.3, 0.004),
        (0.035, 0.09, 3.0, "#4f7562", 0.06, 0.8, 0.009),
    ]
    pagoda_layer = 1
    ridges = []
    for k, (base, amp, scale, color, fog, sharp, trees) in enumerate(layers):
        ridge = ridge_line(noise, xn, horizon - base * short, amp * short, scale, k + 1, sharp, trees * short)
        ridges.append(ridge)
        depth = (ys - ridge[None, :]) / (fog * short)
        a = smoothstep(1.0, 0.0, depth) * (ys > ridge[None, :] - 1)
        a *= smoothstep(-0.02, 0.06, depth)  # soft ridge edge
        tex = noise.fbm(xs / short * (3 + k * 2), ys / short * (9 + k * 3), 4)
        c = hexrgb(color)[None, None, :] * (0.93 + 0.12 * tex[..., None])
        # Ink a little darker right along the ridge, as a brush would
        c = c * (1 - 0.1 * np.exp(-np.clip(depth, 0, None) * 6))[..., None]
        img = over(img, c, a * (ys < horizon + 2))
        if k == pagoda_layer:
            # On a computer, out in the margin beside the page, where the mist is cleared
            px = (0.885 if not tall else 0.76) * w
            ix = int(px)
            pm = pagoda((w, h), short * 0.1, px, ridge[ix] + short * 0.01)
            img = over(img, hexrgb("#7b8f8a"), pm * 0.9)
        # Mist rising between this layer and the next
        wander = (noise.fbm(xs / short * 1.3 + k * 2.7, np.zeros_like(xs) + k, 3) - 0.5) * short * 0.05
        band = np.exp(-(((ys - (horizon - base * short * 0.5) + wander) / (short * 0.045)) ** 2))
        wisps = smoothstep(0.38, 0.72, noise.fbm(xs / short * 2.2 + k * 4, ys / short * 6, 6))
        img = over(img, hexrgb("#eef2ee"), band * wisps * 0.85)

    # The far shore: a line of trees along the water
    shore = horizon - short * 0.012 - short * 0.016 * noise.fbm(xn * 18, np.zeros_like(xn) + 2.2, 4) ** 1.5
    shore_a = (ys > shore[None, :]) & (ys < horizon + 1)
    img = over(img, hexrgb("#53705f") * 1.0, shore_a * 0.85)

    # The lake: pale where it meets the mist, darker toward you, mirroring the hills, with a faint ripple
    lake_v = np.clip((ys - horizon) / (h - horizon), 0, 1)
    water = over(np.zeros((h, w, 3)) + hexrgb("#d4ddd8"), hexrgb("#8fa29c"), lake_v ** 0.8)
    ripple = np.sin(ys * 0.9 / (short / 1080) + noise.fbm(xs / short * 6, ys / short * 40, 3) * 9) * 0.5 + 0.5
    water = water * (0.985 + 0.03 * ripple[..., None] * lake_v[..., None])
    below = ys >= horizon
    # Reflection: the picture above the horizon, flipped, softened and stretched sideways by the ripples
    mirror_rows = np.clip(2 * horizon - ys, 0, h - 1).astype(int)
    refl = img[mirror_rows, xs.astype(int)]
    refl = np.stack([gaussian_filter(refl[..., c], (short * 0.004, short * 0.012)) for c in range(3)], -1)
    water = over(water, refl, 0.38 * (1 - lake_v) ** 1.6)
    img = np.where(below[..., None], water, img)

    # Rain rings on the water, small far away and bigger close up
    rings = np.zeros((h, w))
    for _ in range(70 if not tall else 60):
        rx, ry = rng.uniform(0, w), rng.uniform(horizon + short * 0.03, h)
        depth = (ry - horizon) / (h - horizon)
        r = short * (0.006 + 0.03 * depth) * rng.uniform(0.6, 1.2)
        d = np.sqrt(((xs - rx) / r) ** 2 + ((ys - ry) / (r * (0.22 + 0.1 * depth))) ** 2)
        rings = np.maximum(rings, np.exp(-((d - 1) / 0.12) ** 2) * (d < 1.6) * rng.uniform(0.3, 1.0) * (0.15 + 0.3 * depth))
    img = over(img, hexrgb("#f3f7f4"), rings * 0.4)

    # The pavilion out on the lake, on its causeway, mirrored in the water and a little hazy
    # On a computer, out in the margin beside the page (the page column is misted and covered by panels)
    pcx = (0.105 if not tall else 0.3) * w
    pbase = horizon + short * (0.06 if not tall else 0.05)
    ps = short * (0.15 if not tall else 0.2)
    pm = pavilion((w, h), ps, pcx, pbase)
    pref = pm[np.clip(2 * pbase - ys, 0, h - 1).astype(int), xs.astype(int)] * (ys > pbase)
    pref = gaussian_filter(pref, (short * 0.003, short * 0.006))
    img = over(img, hexrgb("#55655f"), pref * 0.35)
    img = over(img, hexrgb("#56655f"), pm * 0.86)
    # A lantern lit inside, a small warm light in all the grey: the one warm thing in the picture
    lx, ly = pcx, pbase - ps * 0.3
    lamp = np.exp(-(((xs - lx) / (ps * 0.045)) ** 2 + ((ys - ly) / (ps * 0.06)) ** 2))
    halo = np.exp(-(((xs - lx) / (ps * 0.3)) ** 2 + ((ys - ly) / (ps * 0.25)) ** 2))
    img = over(img, hexrgb("#e9c08a"), halo * 0.16)
    img = over(img, hexrgb("#f0c27e"), lamp * 0.75)
    lamp_r = np.exp(-(((xs - lx) / (ps * 0.035)) ** 2 + ((ys - (2 * pbase - ly)) / (ps * 0.14)) ** 2))
    img = over(img, hexrgb("#e3bd85"), lamp_r * 0.22)

    # Mist lying on the water around the pavilion's feet
    low = np.exp(-(((ys - pbase) / (short * 0.03)) ** 2)) * smoothstep(0.3, 0.7, noise.fbm(xs / short * 2 + 7, ys / short * 6 + 1, 5))
    img = over(img, hexrgb("#eef2ee"), low * 0.55)

    # Lotus leaves floating in front, and a couple of flowers
    leaves, flowers = [], []
    groups = [(0.1, 0.94), (0.9, 0.96)] if not tall else [(0.12, 0.95), (0.88, 0.98), (0.55, 1.02)]
    for gx, gy in groups:
        for _ in range(16):
            lx = gx * w + rng.normal(0, short * 0.14)
            ly = gy * h + rng.normal(0, short * 0.05)
            depth = np.clip((ly - horizon) / (h - horizon), 0.25, 1.1)
            leaves.append((lx, ly, short * rng.uniform(0.06, 0.11) * depth, rng.random()))
    leaves.sort(key=lambda l: l[1])
    lc, la = lotus((w, h), leaves, rng)
    img = over(img, lc, la)
    flowers = [(groups[0][0] * w + short * 0.08, groups[0][1] * h - short * 0.16, short * 0.042),
               (groups[0][0] * w - short * 0.05, groups[0][1] * h - short * 0.09, short * 0.03),
               (groups[1][0] * w - short * 0.1, groups[1][1] * h - short * 0.13, short * 0.036)]
    fc, fa = lotus_flowers((w, h), flowers)
    img = over(img, fc, fa)

    # A branch hanging in from the top corner, out of focus
    if tall:
        bc, ba = willow((w, h), (w * 1.04, h * 0.01), (-w * 0.6, h * 0.1), 75, rng)
    else:
        bc, ba = willow((w, h), (-w * 0.03, h * 0.02), (w * 0.4, h * 0.16), 85, rng)
    img = over(img, bc, ba)

    # Rain: a faint veil of fine streaks over everything, and a little paper grain
    slant = xs + ys * 0.06
    streaks = noise.sample(6, slant / short * 160, ys / short * 1.2) * noise.sample(7, slant / short * 40, ys / short * 3)
    img = over(img, hexrgb("#f4f7f5"), smoothstep(0.55, 0.85, streaks) * 0.07)
    grain = np.random.default_rng(SEED + 1).random((h, w, 1)) - 0.5
    img = img + grain * (3.0 / 255)
    return np.clip(img, 0, 1)


def save(arr, name, quality, size=None):
    im = Image.fromarray((arr * 255).round().astype(np.uint8))
    if size:
        im = im.resize(size, Image.LANCZOS)
    path = os.path.join(OUT, name)
    im.save(path, quality=quality, method=6)
    print(name, os.path.getsize(path) // 1024, "KB")


def main():
    wide = render(1920, 1080, False)
    save(wide, "westlake-wide.webp", 74)
    # The shop card: the pavilion with its lantern, on the lake under the hills. Cut at the card's shape (3.2:1) with
    # the pavilion a quarter of the way in, since the card shows the middle of the picture and its little page
    # (pages/shop-looks.css) covers the rest: that puts the pavilion in the gap to the page's left.
    card = wide[491:738, 0:792]
    save(card, "westlake-thumb.webp", 62, (640, 200))
    save(render(1080, 1920, True), "westlake-tall.webp", 74)


if __name__ == "__main__":
    main()
