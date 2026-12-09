"""Draws the Chrome theme's page art: liquid silver, like poured mercury.

It's rendered the way chrome actually looks. A flowing height map (folds twisted around a few swirl points and
pushed around by three layers of slow waves, so they curl, loop and ruffle like poured metal) is lit as a mirror: every point reflects a photo studio around it, a big bright softbox overhead, a window
to one side and a dark horizon band. Flat metal reflects the softbox (bright silver), and the steeper a fold, the
lower it looks, until it catches the dark horizon line. That's where chrome's crisp black edges and white
highlights come from. A little cool blue sits in the shadows, as in real polished metal.

Writes frontend/public/skins/chrome-wide.webp (computers), chrome-tall.webp (phones) and chrome-thumb.webp (the
shop card). index.css uses them only under :root[data-skin="chrome"] and on the Chrome shop card, so nobody else
downloads them. Same seed, same picture: change the seed or the numbers below and run it again. Needs numpy and
Pillow.

    python3 frontend/scripts/make-chrome.py
"""
import os

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 26
# Supersampling: drawn this many times bigger, then shrunk, so the thin bright edges stay smooth
SS = 2


def waves(x, y, rng, n, fmin, fmax):
    """Smooth random field: a sum of sine waves in random directions, bigger ones slower."""
    out = np.zeros_like(x)
    for _ in range(n):
        f = rng.uniform(fmin, fmax)
        a = rng.uniform(0, 2 * np.pi)
        out += np.sin(f * (x * np.cos(a) + y * np.sin(a)) + rng.uniform(0, 2 * np.pi)) / f
    return out / n


def swirl(x, y, rng, n, size):
    """Twist the plane around a few random points, strongest at the middle of each, so folds curl into loops."""
    for _ in range(n):
        cx, cy = rng.uniform(-3.2, 3.2), rng.uniform(-2.4, 2.4)
        r = rng.uniform(0.6, 1.0) * size
        turn = rng.choice([-1, 1]) * rng.uniform(1.4, 2.6)
        dx, dy = x - cx, y - cy
        a = turn * np.exp(-(dx * dx + dy * dy) / (r * r))
        c, s = np.cos(a), np.sin(a)
        x, y = cx + dx * c - dy * s, cy + dx * s + dy * c
    return x, y


def height(x, y, rng):
    """Liquid folds: ridges whose path is bent by swirls and three layers of slow waves (domain warping), so they
    curl, loop back and ruffle instead of running in straight bands."""
    x0, y0 = swirl(x, y, rng, 7, 1.5)
    wx = waves(x0, y0, rng, 8, 0.5, 1.4)
    wy = waves(x0, y0, rng, 8, 0.5, 1.4)
    x1, y1 = x0 + 2.0 * wx, y0 + 2.0 * wy
    vx = waves(x1, y1, rng, 7, 1.2, 2.6)
    vy = waves(x1, y1, rng, 7, 1.2, 2.6)
    x2, y2 = x1 + 0.9 * vx, y1 + 0.9 * vy
    ux = waves(x2, y2, rng, 6, 2.4, 4.5)
    uy = waves(x2, y2, rng, 6, 2.4, 4.5)
    x3, y3 = x2 + 0.32 * ux, y2 + 0.32 * uy
    th = np.radians(-28)
    along = x3 * np.cos(th) + y3 * np.sin(th)
    across = -x3 * np.sin(th) + y3 * np.cos(th)
    h = np.sin(3.0 * across + 1.4 * np.sin(1.1 * along))
    # A second set of folds at an angle to the first, so they cross and pinch into ruffles
    h += 0.55 * np.sin(4.2 * (0.55 * along + 0.83 * across) + 2.5 * wy)
    # Fine ripples riding on the big folds
    h += 0.12 * np.sin(8.0 * across + 3.0 * vx)
    # Round the crests, so they read as thick liquid rather than corrugated sheet, then lay slow swells over it so
    # the flat pools between folds shade gently instead of sitting at one grey
    return np.tanh(1.3 * h) + 0.5 * waves(x, y, rng, 9, 1.2, 2.6)


# The studio, by how high the reflected ray points: 1 is straight up into the softbox, 0 the horizon, below that the
# floor. Hex stops; the sharp drop around 0.3 is the dark horizon band that draws chrome's black edges.
ENV = [
    (-1.00, "#2a2e34"),
    (-0.45, "#6d747d"),
    (-0.10, "#d6dbe1"),
    (0.05, "#7c838c"),
    (0.16, "#1b1e23"),
    (0.27, "#0c0e11"),
    (0.36, "#3d434b"),
    (0.50, "#a3aab3"),
    (0.64, "#f4f6f8"),
    (0.72, "#ffffff"),
    (0.82, "#d3d8de"),
    (0.93, "#b4bbc4"),
    (1.00, "#c6ccd3"),
]


def hex_rgb(h):
    return np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], dtype=np.float64) / 255


def render(w, h, scale, seed=SEED, strength=1.0):
    rng = np.random.default_rng(seed)
    W, H = w * SS, h * SS
    # Same world size per pixel whatever the shape, so the tall and wide pictures have folds the same size
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float64)
    x = (xs - W / 2) / (SS * scale)
    y = (ys - H / 2) / (SS * scale)
    z = height(x, y, rng)

    # Surface normal from the slope
    dzdy, dzdx = np.gradient(z, 1 / (SS * scale))
    k = 0.22 * strength
    nx, ny, nz = -k * dzdx, -k * dzdy, np.ones_like(z)
    inv = 1 / np.sqrt(nx**2 + ny**2 + nz**2)
    nx, ny, nz = nx * inv, ny * inv, nz * inv

    # Looking straight down, the mirror reflects (0, 0, -1) about the normal
    rx, ry, rz = 2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1

    stops = np.array([s for s, _ in ENV])
    cols = np.array([hex_rgb(c) for _, c in ENV])
    img = np.stack([np.interp(rz, stops, cols[:, i]) for i in range(3)], axis=-1)

    # The softbox is brighter toward its top-left corner, so even the gentle swells in the flat pools shade from
    # pale to deeper silver instead of sitting at one grey
    tilt = np.clip(-0.55 * rx - 0.75 * ry, -0.5, 0.5) * np.clip(rz, 0, 1)
    img = img + tilt[..., None] * 0.85

    # A window up and to the left: a sharp white glint on folds that face it
    side = np.sqrt(rx**2 + ry**2) + 1e-6
    face = (rx * -0.62 + ry * -0.78) / side
    glint = np.clip((face - 0.55) / 0.45, 0, 1) ** 2 * np.clip(1 - np.abs(rz - 0.55) / 0.3, 0, 1)
    img = img + glint[..., None] * 0.55

    # Cool blue in the darks, a touch warm-white in the brights, like polished steel under studio light
    lum = img.mean(axis=-1, keepdims=True)
    cool = np.array([0.91, 0.955, 1.03])
    img = img * (cool + (1 - cool) * np.clip(lum, 0, 1))

    img = np.clip(img, 0, 1) ** 1.0
    im = Image.fromarray((img * 255 + 0.5).astype(np.uint8), "RGB")
    return im.resize((w, h), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    render(2000, 1250, 260).save(os.path.join(OUT, "chrome-wide.webp"), quality=82, method=6)
    render(1080, 2160, 260).save(os.path.join(OUT, "chrome-tall.webp"), quality=82, method=6)
    render(360, 300, 150).save(os.path.join(OUT, "chrome-thumb.webp"), quality=80, method=6)
    for name in ("chrome-wide.webp", "chrome-tall.webp", "chrome-thumb.webp"):
        print(name, os.path.getsize(os.path.join(OUT, name)) // 1024, "KB")


if __name__ == "__main__":
    main()
