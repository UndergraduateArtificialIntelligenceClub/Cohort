"""Draws the Peace theme's page art: someone asleep on their back in a wide meadow, in black and white like a page of
manga inked over a photograph.

A heavy sky with the light breaking through low on the left, streaked clouds fanning out of it and dark bars of cloud
over the horizon. A jagged mountain range, a stand of cottonwoods with one big tree, a few fence posts. Then the
meadow, every blade drawn, pale tussocks far off and long dark grass up close, and in it a figure in a pale robe, arms
thrown wide, one knee drawn up, face to the sky. The grass in front grows over them.

Everything is laid out on a plate 335 wide and 597 tall (the phone picture is exactly that; the wide one is the same
plate with more country on both sides). The tones are planned on a coarse grid (SKY, FIELD_HI, FIELD_LO) and the
detail is drawn over that.

It's painted at full brightness and then printed dark: no pixel is brighter than MAX_LUM, so the text colors used
straight on it keep 4.5:1 on any part of it (public/skins/peace.css).

Writes frontend/public/skins/peace-wide.webp (computers), peace-tall.webp (phones) and peace-card.webp (the shop
card, 320 x 100 at one and a half times that, under 10 KB). Same seed, same meadow. Needs numpy, scipy and Pillow. About a minute.

    python3 frontend/scripts/make-peace.py
    python3 frontend/scripts/make-peace.py --preview /some/folder     also saves the unprinted, full-brightness paintings
"""
import os
import sys

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter, map_coordinates, maximum_filter, zoom

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 11
# The brightest any pixel may be (relative luminance): --ink-3 on the open page, #f0f0f0 (0.871), keeps 4.5:1 on 0.154
MAX_LUM = 0.15
# Everything is drawn at twice the size and shrunk, so thin blades and ink lines come out smooth
SS = 2
# The horizon, in plate units
HZ = 234.0

# The sky's tones (0 to 255), top to horizon in rows 25 units apart and left to right in columns 48 apart: dark
# overhead and to the right, the light low on the left, a bright gap along the horizon
SKY = np.array([
    [83, 85, 82, 73, 60, 44, 39],
    [112, 111, 104, 97, 79, 54, 46],
    [142, 148, 133, 126, 107, 88, 63],
    [198, 184, 165, 130, 120, 121, 89],
    [228, 221, 201, 175, 130, 130, 114],
    [225, 219, 218, 199, 194, 181, 169],
    [221, 223, 202, 197, 198, 202, 187],
    [212, 205, 190, 186, 190, 198, 190],
    [205, 196, 186, 182, 188, 204, 214],
], dtype=np.float32)

# The meadow's tones, horizon to the bottom in rows 30 units apart: what the lit tips of the grass reach, and what
# the grass is in its own shade. Bright on the left in the middle distance, a pool of dark where the sleeper lies.
FIELD_HI = np.array([
    [173, 148, 134, 133, 119, 114, 101],
    [159, 129, 115, 102, 117, 112, 108],
    [150, 166, 137, 130, 103, 105, 101],
    [189, 145, 142, 123, 143, 131, 118],
    [134, 143, 125, 142, 144, 153, 141],
    [92, 113, 120, 130, 135, 130, 120],
    [104, 105, 110, 110, 110, 110, 105],
    [75, 79, 90, 90, 90, 95, 90],
    [81, 87, 85, 65, 77, 85, 90],
    [68, 100, 92, 46, 43, 48, 70],
    [80, 90, 37, 68, 70, 66, 42],
    [90, 56, 72, 60, 69, 66, 64],
    [57, 47, 36, 44, 56, 59, 61],
    [50, 44, 36, 40, 50, 52, 50],
], dtype=np.float32)
FIELD_LO = np.array([
    [147, 122, 109, 105, 83, 85, 68],
    [111, 63, 57, 50, 54, 70, 64],
    [97, 102, 83, 68, 57, 55, 43],
    [148, 80, 52, 52, 95, 84, 62],
    [56, 86, 78, 80, 98, 103, 59],
    [45, 74, 80, 85, 90, 85, 42],
    [38, 52, 60, 60, 60, 60, 50],
    [27, 31, 40, 35, 35, 40, 45],
    [26, 31, 30, 23, 26, 30, 35],
    [19, 29, 13, 8, 8, 15, 33],
    [11, 20, 9, 21, 16, 14, 14],
    [9, 8, 17, 18, 19, 14, 12],
    [11, 8, 13, 12, 19, 22, 10],
    [10, 8, 12, 12, 16, 18, 10],
], dtype=np.float32)


class View:
    """Where the plate sits on a canvas: k pixels to a plate unit, plate x = 0 at pixel ox, the horizon at pixel hz."""

    def __init__(self, w, h, k, ox, hz):
        self.w, self.h, self.k, self.ox, self.hz = w, h, k, ox, hz

    def X(self, ux):
        return self.ox + np.asarray(ux) * self.k

    def Y(self, uy):
        return self.hz + (np.asarray(uy) - HZ) * self.k

    def units(self, y0=0, y1=None, step=1):
        """Plate coordinates of every step-th pixel of rows y0 to y1."""
        y1 = self.h if y1 is None else y1
        ys, xs = np.mgrid[y0:y1:step, 0:self.w:step].astype(np.float32)
        return (xs - self.ox) / self.k, HZ + (ys - self.hz) / self.k


# ---------- Noise ----------

def fbm_texture(rng, n=1024, base=8, octaves=6):
    """Cloudy noise, 0 to 1, that repeats at its edges, to sample anywhere."""
    out = np.zeros((n, n), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        cells = base * 2 ** o
        scale = n // cells
        grid = np.pad(rng.random((cells, cells)).astype(np.float32), 2, mode="wrap")
        big = np.asarray(Image.fromarray(grid).resize(((cells + 4) * scale, (cells + 4) * scale), Image.BICUBIC))
        out += big[2 * scale:2 * scale + n, 2 * scale:2 * scale + n] * amp
        total += amp
        amp *= 0.5
    out /= total
    lo, hi = np.percentile(out, [0.5, 99.5])
    return np.clip((out - lo) / (hi - lo), 0, 1)


def sample(tex, u, v):
    n = tex.shape[0]
    return map_coordinates(tex, [np.mod(v, n), np.mod(u, n)], order=1, mode="grid-wrap")


def smooth(a, b, x):
    t = np.clip((np.asarray(x, np.float32) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def plan(grid, ux, uy, y0, dy, x0=24.0, dx=48.0):
    """A tone plan read at plate coordinates, smoothly, holding its edge values outside the plate."""
    fine = plan.cache.get(id(grid))
    if fine is None:
        fine = plan.cache[id(grid)] = zoom(grid, 8, order=3, mode="nearest", grid_mode=True)
    r = ((np.asarray(uy) - y0) / dy + 0.5) * 8 - 0.5
    c = ((np.asarray(ux) - x0) / dx + 0.5) * 8 - 0.5
    return map_coordinates(fine, [r, c], order=1, mode="nearest")


plan.cache = {}


# ---------- Sky, mountains, trees ----------

def paint_sky(v, tex):
    ux, uy = v.units(0, int(v.hz) + 2 * SS, SS)
    # The plan always runs from the top of the canvas to the horizon, however much sky the canvas has
    rows = np.arange(ux.shape[0], dtype=np.float32)[:, None] * SS / v.hz * HZ
    tone = plan(SKY, ux, np.broadcast_to(rows, ux.shape), 12.5, 25.0)
    # Country beyond the plate (the wide picture): the light fades away from where it breaks through
    tone *= 1 - 0.38 * smooth(0, -260, ux) - 0.3 * smooth(335, 640, ux)

    # Streaks fanning out of the light, low on the left
    dx, dy = ux + 300, 430 - uy
    th, r = np.arctan2(dy, dx), np.hypot(dx, dy)
    soft = gaussian_filter(tex, 5, mode="wrap")
    soft = np.clip((soft - soft.min()) / (soft.max() - soft.min()), 0, 1)
    warp = sample(soft, ux * 3.1 + 100, uy * 3.1 + 300) - 0.5
    drift = sample(soft, ux * 1.3 + 700, uy * 1.3 + 200) - 0.5
    fan = 0.7 * sample(soft, th * 1500 + warp * 110 + drift * 90, r * 1.6 + warp * 60) + 0.3 * sample(tex, th * 3200 + 500 + warp * 120, r * 1.0 + 77 + drift * 60)
    # Soft heaps of cloud among the streaks
    heap = 0.75 * sample(soft, ux * 2.2 + drift * 110 + 40, uy * 4.2 + warp * 70 + 500) + 0.25 * sample(tex, ux * 5 + warp * 90, uy * 9 + 20)
    tone = tone + 0.3 * (tone - 120)
    # Flatter, longer cloud nearer the horizon
    flat = sample(tex, ux * 2.0 + 900 + warp * 60, uy * 13 + 50)
    low = smooth(125, 205, uy)
    detail = (0.55 * fan + 0.45 * heap) * (1 - low) + flat * low
    sky = tone * (1.0 + 0.7 * (detail - 0.5))
    # Bright wisps where the fan is thickest, in the lit part of the sky
    sky += 34 * smooth(0.6, 0.85, fan) * smooth(70, 160, tone) * (1 - 0.6 * low)
    # Dark bars of cloud lying over the horizon, and one bank low on the right with the bright gap under it
    bars = smooth(0.6, 0.72, sample(tex, ux * 1.5 + 333 + warp * 25, uy * 24 + 11)) * smooth(132, 165, uy) * smooth(228, 212, uy)
    bank = np.exp(-(((ux - 300) / 80) ** 2 + ((uy - 202) / 8) ** 2) * 1.2)
    bank = np.maximum(bank, 0.8 * np.exp(-(((ux - 560) / 120) ** 2 + ((uy - 208) / 6) ** 2) * 1.2))
    dark = np.clip(bars * 0.62 + bank * 0.85, 0, 1)
    sky = sky * (1 - dark) + (sky * 0.4 + 16) * dark
    im = Image.fromarray(np.clip(sky, 0, 255).astype(np.uint8)).resize((v.w, ux.shape[0] * SS), Image.BICUBIC)
    return np.asarray(im).astype(np.float32)


# The ridge line: plate x, plate y. The big peak stands at the plate's left edge.
RIDGE = [
    (-420, 214), (-380, 200), (-345, 186), (-322, 192), (-300, 176), (-282, 181), (-262, 163), (-248, 158),
    (-236, 166), (-214, 175), (-196, 170), (-176, 182), (-150, 186), (-124, 180), (-98, 190), (-70, 194),
    (-40, 190), (-14, 180), (0, 181), (8, 172), (14, 166), (17, 164), (21, 169), (27, 176), (35, 181), (45, 186),
    (60, 193), (75, 198), (88, 196), (100, 192), (112, 190), (122, 194), (135, 199), (150, 201), (160, 195),
    (168, 191), (176, 195), (190, 203), (215, 210), (240, 212), (252, 213), (275, 219), (300, 225), (318, 229),
    (345, 231), (400, 229), (450, 224), (500, 227), (560, 222), (620, 226), (700, 230), (800, 232),
]


def paint_mountains(v, tex, canvas):
    y0, y1 = max(0, int(v.Y(140))), int(v.hz) + SS
    ux, uy = v.units(y0, y1)
    rx, ry = zip(*RIDGE)
    ridge = np.interp(ux[0], rx, ry) + (sample(tex, ux[0] * 9, ux[0] * 0 + 5) - 0.5) * 4 + (sample(tex, ux[0] * 31, ux[0] * 0 + 9) - 0.5) * 1.8 + (sample(tex, ux[0] * 95, ux[0] * 0 + 2) - 0.5) * 1.2
    depth = np.clip((uy - ridge) / np.maximum(HZ - ridge, 1), 0, 1)
    inside = smooth(-0.25 / v.k, 0.25 / v.k, uy - ridge)
    # The massif on the left in mid grey, the middle range paler with distance, the low ridge on the right a dark
    # shape against the bright gap
    base = 72 + 22 * smooth(40, 110, ux) - 36 * smooth(225, 262, ux) - 10 * smooth(-60, -300, ux)
    # Gullies of snow and rock running down the slope
    a, b = ux * 0.75 + uy * 0.66, -ux * 0.66 + uy * 0.75
    streak = 0.6 * sample(tex, b * 13 + 40, a * 2.4 + 9) + 0.4 * sample(tex, b * 30 + 7, a * 5 + 31)
    left = smooth(250, 200, ux)
    tone = base + (44 * smooth(0.52, 0.72, streak) - 26 * smooth(0.5, 0.3, streak)) * left * (1 - 0.5 * depth)
    # Haze pooling at the foot of the range, thickest on the left where the light is
    haze = depth ** 1.8 * (0.62 * smooth(110, -20, ux) * smooth(-330, -120, ux) + 0.12)
    tone = tone * (1 - haze) + 160 * haze
    canvas[y0:y1] = canvas[y0:y1] * (1 - inside) + tone * inside


def trees(rng, wide):
    """Every clump of leaves as (x, y, radius) in plate units, and the stretches of trunk under them."""
    blobs, trunks = [], []
    # Three small ones standing apart on the left
    blobs += [(22, 223, 5.5), (28, 219, 6.5), (35, 223, 5.5), (29, 227, 6)]
    trunks.append((21, 37, 228))
    # The line of trees
    for x in np.arange(50, 178, 5.0):
        r = rng.uniform(6.5, 12.5)
        top = 204.5 + 4.5 * np.sin(x * 0.11) + rng.normal(0, 2.2)
        blobs.append((x + rng.normal(0, 1), top + r, r))
        blobs.append((x + rng.normal(0, 2), 224 + rng.normal(0, 1.5), 8))
    trunks.append((52, 176, 227))
    # The big cottonwood, standing forward of the rest
    blobs += [
        (205, 196, 23), (190, 206, 17), (226, 190, 19), (240, 205, 17), (214, 181, 13), (200, 186, 13), (229, 179, 9),
        (251, 213, 10), (181, 216, 12), (216, 214, 19), (246, 196, 10), (185, 196, 9), (236, 222, 11), (198, 224, 10),
        (221, 174, 6), (207, 175, 6), (254, 201, 8), (259, 209, 6), (176, 206, 7), (193, 178, 6),
    ]
    # Smaller clumps all round its crown, so its edge is lumpy
    for bx, by, br in list(blobs[-20:]):
        for _ in range(4):
            a = rng.uniform(0, 2 * np.pi)
            blobs.append((bx + np.cos(a) * br * 0.95, min(228, by + np.sin(a) * br * 0.95), br * rng.uniform(0.25, 0.42)))
    trunks.append((190, 246, 228))
    if wide:
        # More stands along the foot of the range, smaller with distance
        for x0, x1, r, y in [(-300, -215, 4.5, 226), (-170, -80, 5.5, 224), (395, 470, 4.5, 227), (540, 640, 3.6, 229)]:
            for x in np.arange(x0, x1, r * 0.75):
                blobs.append((x + rng.normal(0, 1), y + rng.normal(0, 1.6) - r * rng.random(), r * (0.7 + rng.random() * 0.8)))
                blobs.append((x + rng.normal(0, 1), 231, r * 0.9))
    return blobs, trunks


def paint_trees(v, tex, canvas, rng, wide):
    y0, y1 = max(0, int(v.Y(158))), int(v.hz) + SS
    ux, uy = v.units(y0, y1)
    blobs, trunks = trees(rng, wide)
    field = np.full(ux.shape, -1.0, np.float32)
    for bx, by, br in blobs:
        c0, c1 = max(0, int(v.X(bx - br * 1.6))), min(v.w, int(v.X(bx + br * 1.6)) + 1)
        r0, r1 = max(0, int(v.Y(by - br * 1.6)) - y0), min(y1 - y0, int(v.Y(by + br * 1.6)) - y0 + 1)
        if c0 >= c1 or r0 >= r1:
            continue
        d = np.hypot(ux[r0:r1, c0:c1] - bx, uy[r0:r1, c0:c1] - by)
        field[r0:r1, c0:c1] = np.maximum(field[r0:r1, c0:c1], 1 - d / br)
    for x0, x1, top in trunks:
        under = smooth(x0 - 2, x0 + 3, ux) * smooth(x1 + 2, x1 - 3, ux) * smooth(top - 2, top + 2, uy)
        field = np.maximum(field, under * 1.6 - 1)
    # Ragged leafy edges, with sky showing through at the fringe
    rough = (sample(tex, ux * 26 + 11, uy * 26 + 5) - 0.5) * 0.7 + (sample(tex, ux * 80 + 3, uy * 80 + 70) - 0.5) * 0.34
    inside = smooth(0.1, 0.24, field + rough * smooth(0.9, 0.0, field))
    # Nearly black, with light caught on the top and left of each crown
    leaf = sample(tex, ux * 47 + 90, uy * 47 + 14)
    big = smooth(166, 184, ux) * smooth(270, 256, ux)
    tone = 14 + (24 + 46 * smooth(0.42, 0.8, leaf) * smooth(232, 198, uy)) * (1 - 0.72 * big) + 30 * smooth(0.6, 0.85, leaf) * big * smooth(215, 180, uy)
    # Pale trunks and mist between them, down by the ground, in the stand on the left
    trunk = smooth(0.6, 0.8, sample(tex, ux * 55 + 5, uy * 3 + 60)) * smooth(220, 230, uy)
    tone += (14 * trunk + 22 * smooth(222, 234, uy)) * smooth(175, 120, ux)
    canvas[y0:y1] = canvas[y0:y1] * (1 - inside) + tone * inside


# ---------- The meadow ----------

def field_tones(ux, uy, tex):
    """What the grass is at a spot: its lit tone, its shaded tone, and how much of a tussock stands there (0 to 1)."""
    hi = plan(FIELD_HI, ux, uy, 250.0, 30.0)
    lo = plan(FIELD_LO, ux, uy, 250.0, 30.0)
    far = np.log(np.maximum(uy - HZ, 0) + 6)
    # Patches of taller, lit grass and the hollows between them, flattened by distance
    patch = smooth(0.36, 0.64, 0.55 * sample(tex, ux * 3.6 + 300, far * 500 + 40) + 0.45 * sample(tex, ux * 10 + 30, far * 1250 + 400))
    patch = 0.55 + (patch - 0.55) * smooth(0, 46, np.asarray(uy) - HZ)
    edge = 1 - 0.3 * smooth(0, -240, ux) - 0.3 * smooth(335, 620, ux)
    return hi * (0.46 + 0.86 * patch) * edge, lo * (0.2 + 0.78 * patch) * edge, patch


def paint_ground(v, tex, canvas):
    y0 = int(v.hz)
    ux, uy = v.units(y0, v.h)
    hi, lo, _ = field_tones(ux, uy, tex)
    far = np.log(np.maximum(uy - HZ, 0) + 2)
    # Too far off to see a blade: fine streaks of pale and dark. Nearer, the dark between the stems.
    fine = sample(tex, ux * 22 + 70, far * 1500 + 9)
    distant = lo + (hi - lo) * smooth(0.25, 0.8, fine)
    near = smooth(2, 26, uy - HZ)
    canvas[y0:] = distant * (1 - near) + lo * 0.38 * near


# The near edge of the sleeper, in plate units: grass rooted below this line grows in front of them
FRONT = [(-400, 540), (20, 584), (38, 577), (50, 577), (64, 567), (76, 553), (92, 546), (108, 537), (122, 518),
         (133, 498), (140, 489), (180, 489), (230, 491), (262, 489), (280, 490), (303, 497), (331, 507), (359, 518),
         (387, 528), (402, 531), (420, 528), (440, 524), (470, 516), (1200, 480)]


def grow(v, tex, rng, at):
    """Every blade of grass, far to near, as rows of arrays; `at` is where the sleeper lies (dx, dy in plate units)."""
    fx, fy = zip(*FRONT)
    u0, u1 = -v.ox / v.k - 30, (v.w - v.ox) / v.k + 30
    bottom = HZ + (v.h - v.hz) / v.k
    rows = []
    uy = HZ + 2.2
    while True:
        s = (uy - HZ) / 363.0
        height = 1.3 + 66 * s ** 1.55
        if uy - height * 0.3 > bottom + 4:
            break
        gap = 0.2 + 1.45 * s ** 0.9
        n = int((u1 - u0) / gap)
        bx = rng.uniform(u0, u1, n).astype(np.float32)
        by = (uy + rng.uniform(-0.5, 0.5, n) * height * 0.1).astype(np.float32)
        hi, lo, patch = field_tones(bx, by, tex)
        h = height * rng.uniform(0.5, 1.25, n) * (0.6 + 0.75 * patch)
        lean = 0.1 + rng.normal(0, 0.3, n) + (sample(tex, bx * 5 + 600, by * 5 + 20) - 0.5) * 0.9
        bend = rng.normal(0.12, 0.3, n)
        # Far off almost every tip catches the light; up close most blades are dark and a few shine
        lit = rng.random(n) < (0.82 - 0.4 * smooth(0.25, 0.8, s))
        tip = np.where(lit, hi * rng.uniform(0.75, 1.3, n) * (1 + 0.5 * smooth(0.45, 0.9, s)), lo * rng.uniform(0.5, 1.8, n) + 6)
        foot = lo * 0.3
        width = np.maximum(1.0, v.k * (0.2 + 0.75 * s) * rng.uniform(0.6, 1.3, n))
        # In front of the sleeper: dark, pressed-down grass along the body, thinner over the outflung arm
        ahead = by - np.interp(bx - at[0], fx, fy) - at[1]
        front = ahead > 0
        close = front & (ahead < 46) & (bx - at[0] > -20) & (bx - at[0] < 330)
        arm = close & (bx - at[0] < 128)
        keep = ~arm | (rng.random(n) < np.clip(ahead / 46, 0.1, 1) ** 1.4)
        h = np.where(close, h * (0.72 + 0.28 * np.clip(ahead / 46, 0, 1)), h)
        h = np.where(arm, h * 0.7, h)
        body = close & ~arm
        tip = np.where(body & (rng.random(n) < 0.85), np.minimum(tip, 10 + 28 * rng.random(n)), tip)
        rows.append((bx[keep], by[keep], h[keep], lean[keep], bend[keep], foot[keep], tip[keep], width[keep], front[keep]))
        uy += height * 0.1
    return rows


def draw_blades(v, d, rows, in_front):
    line = d.line
    for bx, by, h, lean, bend, foot, tip, width, front in rows:
        pick = np.nonzero(front == in_front)[0]
        if not len(pick):
            continue
        x0, y0 = v.X(bx[pick]), v.Y(by[pick])
        hp = h[pick] * v.k
        # A blade is a curve from its foot through a control point to its tip, drawn as four tapering strokes that
        # lighten toward the tip
        cx, cy = x0 + lean[pick] * hp * 0.5, y0 - hp * 0.62
        x2, y2 = x0 + (lean[pick] + bend[pick]) * hp, y0 - hp
        f, t, w = foot[pick], tip[pick], width[pick]
        if hp.max() < 5:
            for i in range(len(pick)):
                line((x0[i], y0[i], x2[i], y2[i]), fill=int(min(255, 0.4 * f[i] + 0.6 * t[i])), width=1)
            continue
        ts = (0.0, 0.3, 0.58, 0.82, 1.0)
        px = [(1 - a) ** 2 * x0 + 2 * a * (1 - a) * cx + a * a * x2 for a in ts]
        py = [(1 - a) ** 2 * y0 + 2 * a * (1 - a) * cy + a * a * y2 for a in ts]
        shade = [f + (t - f) * a for a in (0.12, 0.45, 0.8, 1.0)]
        taper = (1.0, 0.9, 0.66, 0.4)
        for i in range(len(pick)):
            for j in range(4):
                line((px[j][i], py[j][i], px[j + 1][i], py[j + 1][i]), fill=int(min(255, shade[j][i])), width=max(1, int(w[i] * taper[j] + 0.5)))


# ---------- The sleeper ----------

def curve(points, rounds=2):
    """Rounds a polygon's corners (Chaikin), so shapes drawn from a few points come out as curves."""
    pts = np.asarray(points, np.float32)
    for _ in range(rounds):
        nxt = np.roll(pts, -1, axis=0)
        pts = np.stack([pts * 0.75 + nxt * 0.25, pts * 0.25 + nxt * 0.75], axis=1).reshape(-1, 2)
    return pts


# The far arm and the legs, in plate units (the rest of the sleeper's shapes are inside draw_sleeper)
FAR_SLEEVE = [(218.8, 396.5), (235, 376), (251.6, 355.2), (256, 352.6), (262, 354.6), (269, 361), (273.2, 367.4), (271, 372),
              (262, 380.6), (252.3, 389.6), (243, 399.5), (236, 409), (226, 410)]
FAR_HAND = [(261.0, 360.9), (264.9, 358.8), (268.9, 354.3), (272.0, 350.5), (274.8, 346.3), (274.8, 344.3), (273.7, 343.7), (274.3, 342.6), (274.7, 340.4), (273.7, 339.4), (273.6, 338.6), (272.9, 337.5), (271.3, 337.6), (270.1, 338.5), (268.8, 337.9), (267.3, 338.8), (264.2, 343.2), (262.0, 346.1), (260.9, 344.3), (259.1, 343.7), (257.7, 344.8), (257.3, 348.0), (256.7, 352.1), (256.0, 357.1)]
FAR_FINGERS = [[(268.0, 351.8), (270.9, 348.3), (273.8, 344.3)], [(265.8, 350.1), (269.3, 345.8), (273.4, 340.4)], [(263.6, 348.4), (266.7, 343.8), (270.3, 338.8)]]
FAR_PALM = [(259.0, 355.0), (263.5, 354.0), (267.4, 353.9)]
# The far leg, knee up: thigh, knee cap, shin, the hem at the ankle, then back up the calf to the bend of the knee
FAR_LEG = [(286, 431), (296, 407), (308.6, 382.6), (312.5, 377.5), (319.5, 375.5), (326.5, 377.4), (330.6, 382), (341, 412),
           (353.4, 442.9), (351, 448.6), (345, 451.6), (338.6, 449.1), (330, 430.5), (321.5, 412.4), (317.6, 427), (314, 441.5),
           (306, 450), (292, 446)]
NEAR_LEG = [(296, 444), (319, 461), (345, 476), (371, 490.5), (397, 505), (400.4, 512), (398.4, 520), (391, 527.6), (387, 527),
            (359, 516.5), (331, 506), (303, 495.5), (275, 486), (270, 478), (280, 462)]


def draw_sleeper(v, im, rng, at):
    """Lying on their back, head to the left, face up, arms flung wide, the far knee drawn up, in a pale robe with a
    dark sash over wide pleated trousers. All in plate units. Drawn on a layer of its own, so shadows can be kept
    inside the cloth, then laid on the meadow.

    The hair's locks are dealt from rng after the arm, legs and robe have drawn from it, so anything that changes
    how many numbers those take reshuffles the hair. New random detail goes through rng2 instead."""
    size = im.size
    fig, mask = Image.new("L", size, 0), Image.new("L", size, 0)
    df, dm = ImageDraw.Draw(fig), ImageDraw.Draw(mask)
    ink = 20
    # The grass drawn round the far hand and foot has its own dice, so adding to it never reshuffles the hair, which
    # is drawn with rng further down
    rng2 = np.random.default_rng(SEED + 1)

    def tuft(count, xs, ys, heights):
        """Blades standing in front of something that lies further back than the grass painted over the figure."""
        for _ in range(count):
            x, y, h, lean = rng2.uniform(*xs), rng2.uniform(*ys), rng2.uniform(*heights), rng2.normal(0.1, 0.3)
            stroke([(x, y), (x + lean * h * 0.5, y - h * 0.6), (x + (lean + rng2.normal(0.1, 0.25)) * h, y - h)],
                   int(rng2.choice([18, 30, 46, 110, 150])), float(rng2.choice([0.35, 0.5, 0.7])), 2, spill=True)

    def P(points):
        return [(float(v.X(x + at[0])), float(v.Y(y + at[1]))) for x, y in points]

    def W(u):
        return max(1, int(round(v.k * u)))

    def shape(points, tone, rounds=2, outline=None):
        pts = P(curve(points, rounds)) if rounds else P(points)
        df.polygon(pts, fill=tone)
        dm.polygon(pts, fill=255)
        if outline is not None:
            df.line(pts + pts[:1], fill=outline, width=W(0.32), joint="curve")
            dm.line(pts + pts[:1], fill=255, width=W(0.32))

    def stroke(points, tone, width=0.3, rounds=2, spill=False):
        pts = np.asarray(points, np.float32)
        for _ in range(rounds):
            mid = np.stack([pts[:-1] * 0.75 + pts[1:] * 0.25, pts[:-1] * 0.25 + pts[1:] * 0.75], axis=1).reshape(-1, 2)
            pts = np.concatenate([pts[:1], mid, pts[-1:]])
        df.line(P(pts), fill=tone, width=W(width), joint="curve")
        if spill:
            dm.line(P(pts), fill=255, width=W(width))

    def region(*polys):
        m = Image.new("L", size, 0)
        d = ImageDraw.Draw(m)
        for pts in polys:
            d.polygon(P(curve(pts)), fill=255)
        return m

    def clipped(clip, painter):
        """Paints with painter(draw, tones-mask draw) and keeps only what falls inside clip."""
        layer, lm = Image.new("L", size, 0), Image.new("L", size, 0)
        painter(ImageDraw.Draw(layer), ImageDraw.Draw(lm))
        fig.paste(layer, mask=ImageChops.multiply(lm, clip))

    def shade(clip, dx, dy, blur, strength):
        """Darkens a shape toward one side (dx, dy), softly: the side that turns away from the light."""
        r0, r1 = max(0, int(v.Y(330 + at[1]))), min(size[1], int(v.Y(610 + at[1])))
        if r0 >= r1:
            return
        a = np.asarray(clip, np.float32)[r0:r1] / 255
        seen = gaussian_filter(np.roll(a, (-int(dy * v.k), -int(dx * v.k)), (0, 1)), blur * v.k)
        f = np.asarray(fig, np.float32).copy()
        f[r0:r1] = np.where(a > 0.5, f[r0:r1] * (1 - strength * (1 - seen)), f[r0:r1])
        fig.paste(Image.fromarray(f.astype(np.uint8)))

    def ramp(clip, p0, p1, t0, t1):
        """Lightens or darkens a shape along its length: t0 times its tone at p0, t1 times at p1."""
        r0, r1 = max(0, int(v.Y(330 + at[1]))), min(size[1], int(v.Y(630 + at[1])))
        if r0 >= r1:
            return
        a = np.asarray(clip)[r0:r1] > 127
        ys, xs = np.mgrid[r0:r1, 0:size[0]].astype(np.float32)
        (x0, y0), (x1, y1) = P([p0, p1])
        along = np.clip(((xs - x0) * (x1 - x0) + (ys - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2), 0, 1)
        f = np.asarray(fig, np.float32).copy()
        f[r0:r1] = np.where(a, np.clip(f[r0:r1] * (t0 + (t1 - t0) * along), 0, 255), f[r0:r1])
        fig.paste(Image.fromarray(f.astype(np.uint8)))

    def leaves(roots, tone, heights, widths, spread, most=5):
        """Broad blade shadows fanning up from each root: the grass's shadow lying across the cloth."""
        def painter(dl, dk):
            for rx, ry in roots:
                for _ in range(int(rng.integers(2, most))):
                    a = rng.normal(0, spread)
                    h, w = rng.uniform(*heights), rng.uniform(*widths)
                    sx, sy, cx, cy = np.sin(a), -np.cos(a), np.cos(a), np.sin(a)
                    bow = rng.normal(0, 0.12) * h
                    pts = [
                        (rx - cx * w * 0.3, ry - cy * w * 0.3),
                        (rx + sx * h * 0.4 - cx * w * 0.55 + cx * bow, ry + sy * h * 0.4 - cy * w * 0.55 + cy * bow),
                        (rx + sx * h + cx * bow * 2, ry + sy * h + cy * bow * 2),
                        (rx + sx * h * 0.45 + cx * w * 0.45 + cx * bow, ry + sy * h * 0.45 + cy * w * 0.45 + cy * bow),
                        (rx + cx * w * 0.3, ry + cy * w * 0.3),
                    ]
                    t = int(tone + rng.normal(0, 7))
                    dl.polygon(P(curve(pts, 1)), fill=t)
                    dk.polygon(P(curve(pts, 1)), fill=255)
        return painter

    # The far arm, thrown out across the grass beyond the chest. The robe's wide sleeve lies spread on the ground,
    # the hand open at the end of it, palm up. It's further off than the near arm, so it's smaller. The chest hides
    # where it leaves the shoulder.
    sleeve = FAR_SLEEVE
    shape(sleeve, 216)
    sleeve_in = region(sleeve)
    ramp(sleeve_in, (228, 404), (262, 360), 0.78, 1.06)
    shade(sleeve_in, 4, 4, 3.5, 0.36)
    # Inside the cuff, dark, and the wrist coming out of it
    shape([(253, 355.4), (257.6, 353.8), (263.4, 357.2), (269.4, 363.2), (271.4, 368.4), (266, 366.4), (259.6, 361.4)], 58, 1)
    shape(FAR_HAND, 242, 1)
    shade(region(FAR_HAND), 2, 3, 2, 0.26)
    # The fingers, lying loosely together, and the crease across the palm
    for pts in FAR_FINGERS:
        stroke(pts, 64, 0.24)
    stroke(FAR_PALM, 120, 0.24)
    stroke(FAR_HAND + FAR_HAND[:1], ink, 0.28, 1)
    # Folds running down the sleeve from the shoulder, and its edges
    for pts, tone in [([(231, 400), (243, 384), (255, 366)], 150), ([(238, 403), (251, 388), (264, 373)], 120), ([(225, 397), (236, 383), (247, 368)], 196)]:
        stroke(pts, tone, 0.32)
    stroke(sleeve[:11], ink, 0.3, 1)
    tuft(22, (256, 286), (350, 366), (6, 12))

    # Grass standing in front of that arm, along its near edge
    for _ in range(64):
        x, y = rng.uniform(212, 280), rng.uniform(0, 12)
        y += float(np.interp(x, [212, 236, 272, 280], [400, 404, 370, 368]))
        h, lean = rng.uniform(7, 17), rng.normal(0.1, 0.3)
        stroke([(x, y), (x + lean * h * 0.5, y - h * 0.6), (x + (lean + rng.normal(0.1, 0.25)) * h, y - h)], int(rng.choice([18, 30, 46, 110, 150])), float(rng.choice([0.35, 0.5, 0.7])), 2, spill=True)

    # The legs, away to the right in wide pleated trousers. The far one is drawn up, knee in the air, foot flat in
    # the grass; the near one lies stretched out toward us, mostly lost in the grass, toes up at the end of it.
    far_leg, near_leg = FAR_LEG, NEAR_LEG
    # The trouser cloth hanging in the bend of the knee, in shadow
    drape = [(318, 398), (338, 444), (337, 470), (306, 468), (300, 444)]
    shape(drape, 112)
    for pts, tone in [([(320, 414), (318, 436), (312, 458)], 70), ([(323, 416), (326, 438), (326, 460)], 150), ([(325, 418), (332, 438), (334, 456)], 64)]:
        stroke(pts, tone, 0.34)
    shape(far_leg, 212)
    far_in = region(far_leg)
    drape_in = region(drape)
    ramp(far_in, (300, 436), (318, 386), 0.82, 1.1)
    shade(far_in, 5, 3, 4, 0.4)
    # Pleats running up the thigh to the knee and down the shin, and the cloth pulled tight under the knee cap
    for pts, tone in [([(303, 430), (310, 406), (316, 386)], 140), ([(295, 428), (303, 404), (311, 384)], 196), ([(309, 436), (317, 410), (321, 390)], 104),
                      ([(325, 388), (335, 414), (345, 440)], 110), ([(330, 386), (342, 414), (350, 440)], 190), ([(321, 392), (329, 414), (338, 440)], 150),
                      ([(312, 383), (319, 381), (327, 384)], 120)]:
        stroke(pts, tone, 0.34)
    stroke(far_leg[:16], ink, 0.3, 1)
    # Its foot, bare, flat on the ground
    foot = [(339.6, 455.6), (339.2, 450), (342.6, 446.2), (348.4, 445.4), (353.6, 448.2), (360.4, 451.8), (367, 454.6), (371.6, 457.8),
            (371.4, 461), (365, 462.2), (353, 461.6), (343.6, 460.4)]
    shape(foot, 240, 1)
    shade(region(foot), 0, 4, 2.5, 0.34)
    for pts in [[(364.4, 455.4), (365.6, 460.6)], [(367.6, 456.8), (368.6, 461)], [(361, 454.2), (362.2, 460.2)]]:
        stroke(pts, 70, 0.24, 0)
    stroke([(344.6, 449.8), (347.2, 451.4), (346.4, 454.2)], 110, 0.26)
    stroke(foot + foot[:1], ink, 0.3, 1)
    # The hem round the ankle, and the grass the foot is standing in
    stroke([(353, 443.4), (347, 450.4), (338.6, 450.6)], ink, 0.42)
    tuft(34, (334, 380), (459, 470), (7, 16))

    shape(near_leg, 200)
    near_in = region(near_leg)
    ramp(near_in, (290, 462), (392, 516), 1.14, 0.84)
    shade(near_in, 4, 9, 6, 0.44)
    # Long folds running down it, and the cloth gathered over the knee
    for pts, tone in [([(302, 455), (330, 470), (360, 486), (388, 502)], 150), ([(288, 470), (318, 484), (350, 499), (380, 513)], 112),
                      ([(332, 474), (336, 482), (334, 492)], 96), ([(340, 477), (345, 486), (344, 497)], 130), ([(310, 462), (312, 472), (308, 482)], 140)]:
        stroke(pts, tone, 0.36)
    stroke(near_leg[:6], ink, 0.3, 1)
    # Inside the trouser leg, dark, and the foot fallen outward
    shape([(397, 505), (400.6, 510.6), (399, 519), (392.6, 526.6), (388.4, 525.6), (391, 517), (394, 509.6)], 52, 1)
    toes = [(394.6, 509), (400.6, 502.4), (406.4, 496.4), (411.6, 492.4), (415.6, 492.6), (417.2, 496.4), (415, 501.6), (410.6, 508.6),
            (406, 516.4), (401.4, 523.6), (396.6, 528.6), (391.6, 528.8), (389.6, 524.6), (391.6, 518)]
    shape(toes, 236, 1)
    shade(region(toes), 4, 5, 3, 0.4)
    for pts in [[(411.4, 493.6), (413.4, 497.6)], [(408.6, 495.4), (411, 499.6)], [(405.8, 498), (408.4, 502)]]:
        stroke(pts, 70, 0.26, 0)
    stroke(toes + toes[:1], ink, 0.3, 1)

    # The grass's shadow lying across both legs, low down
    legs_in = ImageChops.lighter(ImageChops.lighter(far_in, drape_in), near_in)
    roots = [(x, 493 + (x - 286) * 0.4 + rng.normal(0, 4)) for x in np.arange(286, 372, 11)] + [(x * 0.5 + 146, 460 + rng.normal(0, 5)) for x in np.arange(300, 400, 20)]
    clipped(legs_in, leaves(roots, 66, (14, 34), (6, 13), 0.8))

    # The sash, dark, its folds catching a little light
    sash = [(300, 418.3), (311, 424), (306, 440), (296, 458), (285, 474), (274, 488), (257, 483), (268, 466), (280, 448), (291, 432)]
    shape(sash, 40)
    sash_in = region(sash)

    def folds(dl, dk):
        for o in (3.2, 6.6, 10.2):
            pts = P([(300 + o, 419 + o * 0.42), (290 + o, 434 + o * 0.3), (277 + o, 453 + o * 0.25), (262 + o, 476 + o * 0.3), (255 + o, 487 + o * 0.3)])
            dl.line(pts, fill=int(104 + rng.random() * 30), width=W(1.1), joint="curve")
            dk.line(pts, fill=255, width=W(1.1))
    clipped(sash_in, folds)

    # The robe over the chest and belly, white where the light falls
    robe = [(153, 418), (160, 410), (168, 404.5), (177, 401.5), (190, 400), (204, 398.4), (214, 398), (224, 398.6), (236, 400),
            (246, 403.5), (257, 410.5), (270, 414.6), (285, 417), (300, 418.3), (291, 432), (280, 448), (268, 466), (257, 483),
            (240, 488), (210, 489), (175, 487), (150, 483), (128, 477), (116, 468), (114, 460), (117, 452), (122, 444), (128, 438), (136, 430), (145, 423)]
    shape(robe, 249)
    robe_in = region(robe)
    shade(robe_in, 0, 10, 8, 0.12)
    # The grass's shadow lies across it in broad blades, low down; the chest stays clean
    roots = [(140, 487), (160, 490), (182, 492), (203, 493), (226, 490)]
    clipped(robe_in, leaves(roots, 98, (26, 64), (11, 22), 0.55, 5))
    clipped(robe_in, leaves([(236, 470), (262, 452), (250, 486), (274, 440)], 90, (26, 58), (5, 10), 0.35))
    # Folds pulled across the chest
    for pts, tone in [([(196, 403), (206, 414), (209, 428)], 170), ([(222, 401), (231, 414), (236, 430)], 160), ([(176, 406), (181, 417), (180, 428)], 184),
                      ([(246, 406), (262, 417), (280, 421)], 110), ([(243, 410), (258, 422), (272, 428)], 140), ([(160, 414), (166, 428), (164, 444)], 176),
                      ([(150, 426), (153, 440), (148, 456)], 150), ([(138, 436), (138, 450), (131, 464)], 120), ([(128, 440), (121, 450), (116, 462)], ink)]:
        stroke(pts, tone, 0.35)
    # Hatching where the belly turns under toward the sash
    for i in range(16):
        t = i / 15
        x, y = 296 - 40 * t, 424 + 58 * t
        stroke([(x - 2, y - 1), (x - 9 - rng.random() * 5, y + 3 + rng.random() * 2)], int(120 + rng.random() * 60), 0.28, 0)
    stroke(robe[:14], ink, 0.3, 1)
    stroke(robe[13:18], ink, 0.3, 1)

    # Hatching where the far sleeve goes down behind the chest
    for i in range(11):
        x, y = 220.5 + i * 1.6, 398 + i * 0.16
        ln = 4.6 + rng.random() * 2
        stroke([(x, y - 0.6), (x + 0.3 * ln + rng.normal(0, 0.3), y - 0.6 - 0.4 * ln), (x + 0.6 * ln, y - 0.6 - 0.8 * ln + rng.random())], int(50 + rng.random() * 110), 0.28)

    # The throat, running into the chest
    shape([(131, 419.5), (143.5, 410), (149.2, 400.5), (156, 399.6), (168, 401), (177, 401.6), (162, 411.5), (147, 424), (135, 433.5), (128, 430)], 248)
    # The collar, crossing over the chest in dark bands
    for off, tone, wd in [(0, 44, 1.2), (3.2, 96, 0.5)]:
        stroke([(175 - off * 0.2, 402.5 + off), (163 - off * 0.5, 409 + off), (147 - off, 421 + off * 0.8), (133 - off, 434 + off * 0.5), (122 - off * 0.6, 447 + off * 0.3), (117, 458)], tone, wd)

    # The face, turned up to the sky: brow, nose, lips and chin in profile along the top
    face = [(120.5, 392.6), (123, 389.6), (125.2, 388), (126.2, 387.6), (127.5, 385.7), (128.8, 387.4), (129.6, 388.9), (132, 389.4),
            (133.8, 390.2), (135.8, 389.7), (137.8, 390.7), (141.6, 389.8), (145.4, 391.5), (148.4, 396), (149, 400.4), (144, 408.5),
            (137, 414.5), (130.5, 419.5), (126, 419), (121, 416.5), (117.6, 410.5), (116.4, 402.5), (117.8, 396.5)]
    shape(face, 244, 1)
    face_in = region(face)
    shade(face_in, -4, 3, 3, 0.22)
    # The plane under the jaw, in shade
    shape([(145.6, 392), (148.6, 396.2), (149.4, 400.6), (153, 401.5), (146, 410), (137, 416), (139.5, 408), (143.6, 400)], 150, 1)
    stroke(face[:17], ink, 0.3, 1)
    # Brow and closed eye, nostril, the corner of the mouth
    stroke([(116.8, 396.6), (115.9, 399.6), (116.3, 402.8)], 96, 0.45)
    stroke([(119.2, 397.4), (118.1, 400.4), (118.7, 403.4)], ink, 0.5)
    stroke([(119.8, 399.2), (119.5, 401.6)], 120, 0.25, 0)
    stroke([(128.2, 389.4), (128.8, 390.6)], ink, 0.5, 0)
    stroke([(133.4, 390.4), (133.2, 392.2), (134.2, 393.6)], ink, 0.3)

    # Hair, fair and tousled: locks swept back from the brow and round the ear, each one pale with an inked edge
    hair = [(120.5, 392.6), (117, 391.2), (112.5, 392.6), (107.5, 396.4), (102.6, 402.6), (99.8, 410), (99.2, 418), (101, 426),
            (105, 432), (110.4, 436.2), (116.4, 438.6), (122.4, 439.2), (127.6, 437.4), (131.6, 433), (134.4, 427), (133, 420.5),
            (130.5, 419.5), (126, 419), (121, 416.5), (117.6, 410.5), (116.4, 402.5), (117.8, 396.5)]
    shape(hair, 150, 1)
    inside = np.asarray(region(hair)) > 0

    def flow(px, py):
        # Hair runs round the skull, away from the face
        rx, ry = px - 123, py - 410
        n = max(1e-3, np.hypot(rx, ry))
        tx, ty = -ry / n, rx / n
        if tx > 0:
            tx, ty = -tx, -ty
        tx, ty = tx - 0.3 + rng.normal(0, 0.22), ty + 0.3 + rng.normal(0, 0.22)
        n = np.hypot(tx, ty)
        return tx / n, ty / n

    def spots(count):
        found = []
        while len(found) < count:
            px, py = rng.uniform(98, 136), rng.uniform(390, 441)
            yy, xx = int(v.Y(py + at[1])), int(v.X(px + at[0]))
            if not (0 <= yy < size[1] and 0 <= xx < size[0]):
                return found
            if inside[yy, xx]:
                found.append((px, py))
        return found

    # Furthest from the face first, so the locks at the brow lie on top
    for px, py in sorted(spots(64), key=lambda q: q[0] - q[1] * 0.4):
        tx, ty = flow(px, py)
        ln, wd, bow = rng.uniform(7, 14), rng.uniform(2.0, 4.2), rng.normal(0, 1.6)
        nx, ny = -ty, tx
        lock = [(px - nx * wd * 0.35, py - ny * wd * 0.35), (px + tx * ln * 0.45 - nx * (wd * 0.55 - bow), py + ty * ln * 0.45 - ny * (wd * 0.55 - bow)),
                (px + tx * ln + nx * bow * 1.6, py + ty * ln + ny * bow * 1.6),
                (px + tx * ln * 0.5 + nx * (wd * 0.45 + bow), py + ty * ln * 0.5 + ny * (wd * 0.45 + bow)), (px + nx * wd * 0.35, py + ny * wd * 0.35)]
        low = py > 429 and px > 119
        shape(lock, int(rng.choice([70, 96, 120] if low else [206, 222, 236, 246, 250])), 1, outline=int(rng.choice([30, 48, 76])))
    for px, py in spots(46):
        tx, ty = flow(px, py)
        ln, bow = rng.uniform(4, 10), rng.normal(0, 1.2)
        stroke([(px, py), (px + tx * ln * 0.5 - ty * bow, py + ty * ln * 0.5 + tx * bow), (px + tx * ln, py + ty * ln)], int(rng.choice([40, 70, 110, 250])), 0.25, 2, spill=True)
    # The ear, with the hair falling round it
    ear = [(121.8, 420), (124, 417.8), (126.8, 418.2), (128.4, 421.4), (127.6, 425.4), (125, 427.2), (122.6, 425.8), (121.4, 423)]
    shape(ear, 238, outline=40)
    stroke([(123.8, 420.6), (125.8, 420.4), (126.4, 422.6), (125.2, 424.8)], 90, 0.3)
    shape([(124.2, 421.6), (125.4, 421.4), (125.8, 423), (124.8, 424)], 120, 1)

    # The near arm, flung down toward us in the robe's wide sleeve: lit along its top, dark where it lies in the grass
    arm = [(114, 461), (124, 470), (135, 492), (122, 514), (108, 533), (92, 542), (79, 546.5), (73, 548.5), (66, 541), (76, 528), (86, 514), (96, 497), (105, 480), (111, 468)]
    shape(arm, 184)
    arm_in = region(arm)
    ramp(arm_in, (116, 462), (72, 545), 1.3, 0.78)
    shade(arm_in, 8, 6, 5, 0.6)
    for pts, tone in [([(118, 470), (108, 492), (96, 512)], 96), ([(126, 482), (114, 504), (100, 524)], 56), ([(108, 478), (99, 496), (90, 512)], 228),
                      ([(82, 524), (88, 532), (96, 536)], 50), ([(78, 530), (84, 539), (90, 542)], 76), ([(111, 470), (100, 490), (90, 508), (80, 524)], 214)]:
        stroke(pts, tone, 0.4)
    stroke(arm[8:] + arm[:1], ink, 0.3, 1)
    # The hand, open, fingers lying loosely together
    palm = [(73, 548.5), (66, 541), (60, 544.6), (54, 549.4), (48.4, 554.6), (43.6, 560.4), (40.4, 566.4), (40, 571.6), (43.4, 574.8),
            (48.6, 575), (54, 572), (59.6, 567), (64.6, 561), (69.4, 555)]
    shape(palm, 150)
    shade(region(palm), 5, 5, 3, 0.55)
    for pts, tone in [([(59, 548.6), (51, 556.4), (44.6, 564.6), (42, 570.4)], 54), ([(62.6, 553), (55, 561), (49, 568.6), (46, 573.6)], 46),
                      ([(66, 557.6), (59.4, 565), (54, 571)], 54), ([(54.6, 550.6), (48, 557), (43.6, 563.4)], 206)]:
        stroke(pts, tone, 0.32)
    stroke(palm + palm[:1], ink, 0.3, 1)

    im.paste(fig, mask=mask)


# ---------- Putting it together ----------

def paint(w, h, k, ox, hz, wide, at=(0.0, 0.0)):
    """The whole painting at full brightness, as tones 0 to 255. `at` moves the sleeper from their place on the
    plate (the shop card brings them up toward the trees, so the whole scene fits its strip)."""
    rng = np.random.default_rng(SEED)
    tex = fbm_texture(rng)
    v = View(w * SS, h * SS, k * SS, ox * SS, hz * SS)
    canvas = np.zeros((v.h, v.w), np.float32)
    sky = paint_sky(v, tex)
    canvas[:sky.shape[0]] = sky[:v.h]
    paint_mountains(v, tex, canvas)
    paint_trees(v, tex, canvas, rng, wide)
    paint_ground(v, tex, canvas)

    im = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    # A few fence posts out by the trees
    for px in (14, 19, 30, 41, 47) + ((-40, -52, -66, 372, 384) if wide else ()):
        d.line((float(v.X(px)), float(v.Y(232.5)), float(v.X(px)), float(v.Y(236.5))), fill=38, width=max(1, int(v.k * 0.35)))
    rows = grow(v, tex, rng, at)
    draw_blades(v, d, rows, False)
    draw_sleeper(v, im, rng, at)
    draw_blades(v, ImageDraw.Draw(im), rows, True)

    im = im.resize((w, h), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    # The corners fall off, and a little grain, like a print
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    corner = ((xx / w - 0.5) * 2) ** 2 * 0.5 + np.clip((yy / h - 0.5) * 2, 0, 1) ** 2.5 * 0.5
    a *= 1 - 0.3 * np.clip(corner, 0, 1)
    a += rng.normal(0, 2.0, a.shape)
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    return out.filter(ImageFilter.UnsharpMask(radius=1.2, percent=40, threshold=2))


def printed(im):
    """The painting printed dark: its whole range squeezed under MAX_LUM, with the middle tones held up so the grass
    still reads, then anything left over clipped."""
    a = np.asarray(im).astype(np.float64) / 255
    # A little under the limit, because saving as WebP shifts pixels a level or two either way
    top = 1.055 * (MAX_LUM * 0.93) ** (1 / 2.4) - 0.055
    out = top * a ** 0.85
    lum = np.where(out <= 0.04045, out / 12.92, ((out + 0.055) / 1.055) ** 2.4)
    lum = np.minimum(lum, MAX_LUM)
    out = np.where(lum <= 0.0031308, lum * 12.92, 1.055 * lum ** (1 / 2.4) - 0.055)
    grey = np.floor(np.clip(out, 0, 1) * 255).astype(np.uint8)
    return Image.fromarray(grey)


def luminance(im):
    a = np.asarray(im.convert("L")).astype(np.float64) / 255
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def save(im, name, quality, size=None, limit=None):
    """Saves a WebP. With a limit, makes sure the saved picture itself has no pixel brighter than it: WebP's rounding
    pushes a few pixels beside a hard edge over, so those spots are darkened in the source and it's saved again."""
    if size:
        im = im.resize(size, Image.LANCZOS)
    path = os.path.join(OUT, name)
    src = np.asarray(im.convert("L")).astype(np.float32)
    top = (1.055 * limit ** (1 / 2.4) - 0.055) * 255 if limit else 255
    for _ in range(30):
        Image.fromarray(np.clip(src, 0, 255).astype(np.uint8)).convert("RGB").save(path, quality=quality, method=6)
        saved = np.asarray(Image.open(path).convert("L")).astype(np.float32)
        if limit is None or luminance(Image.open(path)).max() <= limit:
            break
        src -= maximum_filter(np.clip(saved - top + 1.5, 0, None), 7) * 1.2
    brightest = f", brightest pixel {luminance(Image.open(path)).max():.3f}" if limit else ""
    print(name, os.path.getsize(path) // 1024, "KB" + brightest)


def main():
    preview = sys.argv[sys.argv.index("--preview") + 1] if "--preview" in sys.argv else None
    # The phone picture is the plate itself; the wide one is the plate with more country on both sides
    tall = paint(1080, 1920, 1080 / 335, 0, 1920 * HZ / 597, False)
    wide = paint(1920, 1080, 2.2, 446, 400, True)
    if preview:
        tall.save(os.path.join(preview, "peace-tall-full.png"))
        wide.save(os.path.join(preview, "peace-wide-full.png"))
    save(printed(tall), "peace-tall.webp", 58, limit=MAX_LUM)
    save(printed(wide), "peace-wide.webp", 58, limit=MAX_LUM)
    # The card: the whole scene small, the sleeper brought up under the trees, and brighter than the page art so the
    # small picture reads. A shop card shows about the left half of its picture, so the scene sits there.
    card = paint(480, 150, 0.5, 5, 40, True, at=(0.0, -100.0))
    save(card.point(lambda t: int(t * 0.88)), "peace-card.webp", 38)


if __name__ == "__main__":
    main()
