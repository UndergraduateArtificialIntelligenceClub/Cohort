"""Draws the Heavenly theme's page art: a painted sky at dawn. Pink and cream clouds pile up under a lavender sky, a
thin crescent moon hangs between them, soft rays of light slant down from behind the clouds, glints sparkle in the
light, and a still lake at the bottom mirrors it all, with one ripple spreading across it.

The clouds are drawn the way cumulus actually work: each bank is a heap of round billows (smaller billows on top of
bigger ones), so each billow is lit like a soft ball, with a cream face toward the light, a warm pink middle and
lilac shade underneath, and banks in front cast shade on the ones behind. A grain like canvas and a little bloom
around the brights make it look painted rather than rendered.

Writes frontend/public/skins/heavenly-wide.webp (computers), heavenly-tall.webp (phones) and heavenly-thumb.webp (the
shop card, under 10 KB). Only public/skins/heavenly.css (fetched only by people wearing the theme) and the Heavenly
shop card use them, so nobody else downloads them. Same seed, same picture: change the seed or the numbers below and
run it again. Needs numpy and Pillow.

    python3 frontend/scripts/make-heavenly.py
"""
import os

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 7


def hex_rgb(h):
    return np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], dtype=np.float64) / 255


def ramp(t, stops):
    """Colors along t, from (position, hex) stops"""
    pos = np.array([p for p, _ in stops])
    cols = np.array([hex_rgb(c) for _, c in stops])
    return np.stack([np.interp(t, pos, cols[:, i]) for i in range(3)], axis=-1)


def blur(a, sigma):
    """Gaussian blur, done in the frequency domain, with mirrored edges so nothing wraps around"""
    if sigma <= 0:
        return a
    pad = int(3 * sigma) + 1
    p = np.pad(a, pad, mode="reflect")
    fy = np.fft.fftfreq(p.shape[0])[:, None]
    fx = np.fft.rfftfreq(p.shape[1])[None, :]
    g = np.exp(-2 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))
    return np.fft.irfft2(np.fft.rfft2(p) * g, s=p.shape)[pad:-pad, pad:-pad]


def fbm(h, w, rng, cell, octaves=5):
    """Soft cloudy noise from about -1 to 1: random grids, each twice as fine and half as strong, smoothly enlarged"""
    out = np.zeros((h, w))
    amp, total = 1.0, 0.0
    for _ in range(octaves):
        gh, gw = max(2, int(h / cell) + 2), max(2, int(w / cell) + 2)
        grid = Image.fromarray(rng.uniform(-1, 1, (gh, gw)).astype(np.float32), "F")
        out += amp * np.asarray(grid.resize((w, h), Image.BICUBIC), dtype=np.float64)
        total += amp
        amp *= 0.5
        cell /= 2
    return out / total


def shifted(a, dx, dy):
    """a, looked at dx right and dy down of each pixel; past the edge it repeats the edge (no wrapping around)"""
    h, w = a.shape
    p = np.pad(a, ((abs(dy), abs(dy)), (abs(dx), abs(dx))), mode="edge")
    return p[abs(dy) + dy : abs(dy) + dy + h, abs(dx) + dx : abs(dx) + dx + w]


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def billows(rng, x0, x1, base, size, depth=3):
    """One cloud bank as a list of balls (x, y, r): big ones along its base, then smaller ones piled on their upper
    sides, which is what gives cumulus its cauliflower tops."""
    balls = []
    x = x0
    while x < x1:
        # A mound, not a wall: biggest and tallest in the middle of the bank, lower toward its ends
        env = np.sin(np.pi * np.clip((x - x0) / (x1 - x0), 0, 1)) ** 0.7
        r = size * rng.uniform(0.75, 1.1) * (0.45 + 0.55 * env)
        balls.append((x, base - r * 0.3 - size * 0.7 * env * rng.uniform(0.6, 1.0), r))
        x += r * rng.uniform(0.6, 0.95)
    level = balls
    for _ in range(depth):
        nxt = []
        for bx, by, br in level:
            for _ in range(rng.integers(1, 4)):
                a = rng.uniform(-np.pi * 0.92, -np.pi * 0.08)  # the upper half: y grows downward
                r = br * rng.uniform(0.42, 0.66)
                d = br * rng.uniform(0.55, 0.85)
                nxt.append((bx + np.cos(a) * d, by + np.sin(a) * d, r))
        balls += nxt
        level = nxt
    return balls


def bank(h, w, balls, rng, light, s):
    """Draws one bank: how much cloud each pixel holds (alpha) and its color. The outline is the heap of balls,
    frayed by billowing noise; the shading comes from how much cloud lies between each point and the light, worked
    out at a few sizes so both the big towers and the small puffs on them are lit."""
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    shape = np.full((h, w), -1.0)
    for bx, by, br in balls:
        # Far enough out that the ball's field has dropped below the empty sky's -1 at the box's edge
        m = br * 1.45
        ya, yb = max(0, int(by - m)), min(h, int(by + m) + 1)
        xa, xb = max(0, int(bx - m)), min(w, int(bx + m) + 1)
        if ya >= yb or xa >= xb:
            continue
        d2 = ((xs[ya:yb, xa:xb] - bx) ** 2 + (ys[ya:yb, xa:xb] - by) ** 2) / (br * br)
        np.maximum(shape[ya:yb, xa:xb], 1 - d2, out=shape[ya:yb, xa:xb])

    # Billowing noise: folded so it makes rounded lumps rather than smooth hills
    billow = 1 - np.abs(fbm(h, w, rng, s * 0.16, 6))
    fine = fbm(h, w, rng, s * 0.05, 4)
    f = shape + 0.38 * (billow - 0.6) + 0.1 * fine
    # Thinner toward the base, where cumulus fade into haze
    alpha = smoothstep(-0.02, 0.3, f)
    alpha = 0.55 * alpha + 0.45 * blur(alpha, s * 0.004)

    lx, ly = light
    lit = np.zeros((h, w))
    for scale, weight in ((0.012, 0.45), (0.035, 0.35), (0.09, 0.2)):
        d = blur(alpha * (0.6 + 0.4 * billow), s * scale)
        step = int(round(s * scale * 1.6)) or 1
        toward = shifted(d, int(round(lx * step)), int(round(ly * step)))
        lit += weight * np.tanh((d - toward) * 6)
    lit = np.clip(0.62 + 1.1 * lit + 0.1 * fine, 0, 1)
    # Lower in the bank, less light gets through
    tops = blur(alpha, s * 0.06)
    lit = np.clip(lit - 0.18 * smoothstep(0.55, 1.0, tops), 0, 1)

    color = ramp(
        lit,
        [
            (0.00, "#a993bf"),
            (0.25, "#c49fc0"),
            (0.48, "#e8b7c9"),
            (0.68, "#f6cdd3"),
            (0.85, "#fde6df"),
            (1.00, "#fff7ef"),
        ],
    )
    # Silver lining: the thin edge facing the light glows
    rim = smoothstep(0.0, 0.5, alpha) * (1 - smoothstep(0.5, 1.0, alpha)) * smoothstep(0.6, 0.9, lit)
    color = color + rim[..., None] * np.array([0.08, 0.07, 0.05])
    return alpha, np.clip(color, 0, 1)


def crescent(h, w, cx, cy, r):
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    a = np.hypot(xs - cx, ys - cy)
    b = np.hypot(xs - (cx - r * 0.42), ys - (cy - r * 0.26))
    disc = np.clip(r - a + 0.5, 0, 1)
    bite = np.clip(r * 0.97 - b + 0.5, 0, 1)
    return disc * (1 - bite)


def sparkle(img, x, y, size, strength):
    """A four-pointed glint with a soft halo, added on top (like light on water)"""
    h, w, _ = img.shape
    rad = int(size * 3)
    ya, yb = max(0, int(y) - rad), min(h, int(y) + rad + 1)
    xa, xb = max(0, int(x) - rad), min(w, int(x) + rad + 1)
    if ya >= yb or xa >= xb:
        return
    ys, xs = np.mgrid[ya:yb, xa:xb].astype(np.float64)
    dx, dy = np.abs(xs - x), np.abs(ys - y)
    halo = np.exp(-(dx**2 + dy**2) / (2 * (size * 0.55) ** 2))
    core = np.exp(-(dx**2 + dy**2) / (2 * (size * 0.12) ** 2))
    rays = np.exp(-dy / (size * 0.05)) * np.exp(-dx / (size * 0.9)) + np.exp(-dx / (size * 0.05)) * np.exp(-dy / (size * 0.9))
    glow = 0.35 * halo + core + 0.7 * rays
    img[ya:yb, xa:xb] += strength * glow[..., None] * np.array([1.0, 0.96, 0.88])


def render(w, h, layout, seed=SEED):
    rng = np.random.default_rng(seed)
    s = min(w, h)
    horizon = int(h * layout["horizon"])
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    v = ys / horizon

    # The sky: periwinkle up high, lavender, then a pink and peach glow down at the horizon
    img = ramp(
        np.clip(v, 0, 1),
        [(0.0, "#a3a3d6"), (0.3, "#b6b1df"), (0.58, "#cfbfe2"), (0.82, "#ebcbdc"), (1.0, "#f8dfdc")],
    )
    sx, sy = layout["sun"]
    sun = np.exp(-(((xs - sx * w) / (0.6 * s)) ** 2 + ((ys - sy * h) / (0.5 * s)) ** 2))
    img = img + sun[..., None] * np.array([0.1, 0.07, 0.03])
    # High wisps, stretched sideways by the wind
    wisp = fbm(h, w // 4, rng, s * 0.03, 5)
    wisp = np.asarray(Image.fromarray(wisp.astype(np.float32), "F").resize((w, h), Image.BICUBIC), dtype=np.float64)
    wisp = smoothstep(0.1, 0.6, wisp) * (1 - smoothstep(0.5, 1.0, v))
    img = img * (1 - 0.35 * wisp[..., None]) + hex_rgb("#efe2f2") * 0.35 * wisp[..., None]

    # The moon, behind the clouds, with a soft glow
    mx, my, mr = layout["moon"]
    moon = crescent(h, w, mx * w, my * h, mr * s)
    glow = blur(moon, mr * s * 1.2) * 5 + blur(moon, mr * s * 0.18) * 1.6
    img = img + np.clip(glow, 0, 1)[..., None] * np.array([0.2, 0.18, 0.13])
    img = img * (1 - moon[..., None]) + moon[..., None] * hex_rgb("#fffaea")

    # The light comes from behind the clouds, high and to the side, where the rays start
    lx, ly = sx * w - w / 2, sy * h - h / 2
    norm = np.hypot(lx, ly)
    light = (lx / norm, ly / norm)

    # Cloud banks, back to front: each in front shades the ones behind it a little, and farther ones are paler and
    # bluer, as distance does to anything
    banks = layout["banks"]
    for i, (x0, x1, base, size) in enumerate(banks):
        balls = billows(rng, x0 * w, x1 * w, base * h, size * s)
        alpha, color = bank(h, w, balls, rng, light, s)
        haze = 0.32 * (1 - i / max(1, len(banks) - 1)) ** 1.5
        color = color * (1 - haze) + hex_rgb("#dccfe9") * haze
        img = img * (1 - 0.07 * blur(alpha, s * 0.04)[..., None])
        img = img * (1 - alpha[..., None]) + color * alpha[..., None]

    # Rays of light fanning down from behind the clouds: a few broad soft beams
    ang = np.arctan2(ys - sy * h, xs - sx * w)
    streak = np.zeros_like(ang)
    for f, a in ((5, 1.0), (13, 0.5), (29, 0.25)):
        streak += a * np.sin(f * ang + rng.uniform(0, 6.3))
    streak = smoothstep(0.3, 1.6, streak)
    dist = np.hypot(xs - sx * w, ys - sy * h) / s
    rays = streak * np.exp(-dist * 0.9) * smoothstep(0.05, 0.4, dist)
    img = img + 0.13 * rays[..., None] * np.array([1.0, 0.93, 0.8])

    # The lake: the sky above the horizon, mirrored, rippled, and a little darker and bluer
    if horizon < h:
        depth = h - horizon
        rows = np.arange(depth)
        t = rows / depth
        src = np.clip(horizon - 1 - (rows * (1 + 0.5 * t)).astype(int), 0, horizon - 1)
        lake = img[src].copy()
        wobble = (np.sin(rows * 0.8 / (1 + 2.5 * t) + 1.3) * (1 + 9 * t) + fbm(depth, 2, rng, 3, 3)[:, 0] * 3).astype(int)
        for r in range(depth):
            lake[r] = np.roll(lake[r], wobble[r], axis=0)
        lake = np.stack([blur(lake[..., c], 1.2 + 2 * t.mean()) for c in range(3)], axis=-1)
        lake = lake * np.array([0.9, 0.9, 0.95]) + np.array([0.02, 0.02, 0.05])
        # One ripple ring spreading out, flattened by perspective
        rx, ry = layout["ripple"]
        dx = (xs[horizon:] - rx * w) / (0.4 * s)
        dy = (ys[horizon:] - (horizon + ry * depth)) / (0.075 * s)
        rr = np.hypot(dx, dy)
        ring = np.sin(rr * 30) * np.exp(-((rr - 0.5) / 0.4) ** 2) * smoothstep(0.05, 0.25, rr)
        lake = lake + ring[..., None] * 0.045
        lake = lake * (1 - 0.07 * t[:, None, None])
        img = np.concatenate([img[:horizon], lake], axis=0)
        # Mist where the water meets the clouds
        mist = np.exp(-(((ys - horizon) / (0.025 * s)) ** 2))
        img = img * (1 - 0.5 * mist[..., None]) + hex_rgb("#f6e3ea") * 0.5 * mist[..., None]

    # Glints: mostly dancing on the water, a few in the sky
    for _ in range(layout["glints"]):
        if horizon < h and rng.random() < 0.6:
            gx, gy = rng.uniform(0, w), horizon + 6 + (h - horizon - 6) * rng.random() ** 1.3
            size = s * rng.uniform(0.005, 0.014)
        else:
            gx, gy = rng.uniform(0, w), rng.uniform(0, horizon * 0.75)
            size = s * rng.uniform(0.004, 0.01)
        if rng.random() < 0.1:
            size *= 1.8
        sparkle(img, gx, gy, size, rng.uniform(0.2, 0.6))

    # A painted finish: a soft bloom around the brights, then canvas grain
    lum = img.mean(axis=-1)
    bloom = blur(np.clip(lum - 0.88, 0, None), s * 0.015)
    img = img + bloom[..., None] * np.array([1.0, 0.9, 0.8])
    grain = rng.normal(0, 1, (h, w))
    img = img + 0.01 * (grain + 0.6 * blur(grain, 1.2))[..., None]
    img = np.clip(img, 0, 1)
    return Image.fromarray((img * 255 + 0.5).astype(np.uint8), "RGB")


# Where things sit, as fractions of the picture: (x from, x to, base, billow size) for each bank, back to front.
# Wide screens see the art in the margins beside the page and behind the nav, so the clouds pile up on both sides.
WIDE = {
    "horizon": 0.84,
    "sun": (0.78, 0.02),
    "moon": (0.27, 0.2, 0.045),
    "ripple": (0.5, 0.42),
    "glints": 40,
    "banks": [
        (0.25, 0.8, 0.84, 0.09),
        (-0.05, 0.3, 0.86, 0.19),
        (0.68, 1.06, 0.85, 0.21),
        (-0.1, 0.18, 0.88, 0.25),
        (0.82, 1.1, 0.9, 0.24),
    ],
}
# Phones see it behind the header and the tab bar, and softly behind the page
TALL = {
    "horizon": 0.8,
    "sun": (0.85, 0.05),
    "moon": (0.27, 0.15, 0.07),
    "ripple": (0.45, 0.45),
    "glints": 32,
    "banks": [
        (0.2, 1.0, 0.62, 0.11),
        (-0.15, 0.45, 0.72, 0.22),
        (0.45, 1.15, 0.78, 0.26),
        (-0.2, 0.6, 0.82, 0.3),
    ],
}


def main():
    os.makedirs(OUT, exist_ok=True)
    render(2000, 1250, WIDE).save(os.path.join(OUT, "heavenly-wide.webp"), quality=80, method=6)
    render(1080, 2160, TALL).save(os.path.join(OUT, "heavenly-tall.webp"), quality=80, method=6)
    render(2000, 1250, WIDE).resize((480, 300), Image.LANCZOS).save(
        os.path.join(OUT, "heavenly-thumb.webp"), quality=72, method=6
    )
    for name in ("heavenly-wide.webp", "heavenly-tall.webp", "heavenly-thumb.webp"):
        print(name, os.path.getsize(os.path.join(OUT, name)) // 1024, "KB")


if __name__ == "__main__":
    main()
