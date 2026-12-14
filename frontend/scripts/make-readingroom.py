"""Draws the Reading Room theme's page art: a library after dark, walls of bookshelves fading into shadow and one green
glass reading lamp hanging over them, throwing a warm pool of light.

The shelves are bays of old books (cloth spines in oxblood, bottle green, navy, ochre and brown, some with gilt
bands), each spine shaded round like a real one, with dark wooden boards and uprights between. The lamp hangs on its
chain near the top right; the light falls off from it across the shelves and the rest of the room sinks into dark.

Everything is kept dim: no pixel is brighter than MAX_LUM, so --ink-3 (#a89e88) keeps 4.5:1 on any part of the
picture, and public/skins/readingroom.css lays a darker veil over the middle of the page on top.

Writes frontend/public/skins/readingroom-wide.webp (computers), readingroom-tall.webp (phones) and
readingroom-card.webp (the shop card, 320 x 100 at twice that, under 10 KB). Only the one that fits is downloaded,
and only by people wearing it. Same seed, same room. Needs numpy and Pillow.

    python3 frontend/scripts/make-readingroom.py
"""
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 11
# The brightest any pixel may be (relative luminance): --ink-3, #a89e88 (0.358), keeps 4.5:1 on 0.0396
MAX_LUM = 0.037

# Cloth and leather spines, as they'd look in good light; the lamp and the dark do the rest
SPINES = ["#6e2a22", "#7a3326", "#2f4a36", "#24402f", "#2a3550", "#1f2d45", "#8a6a2c", "#6b4a26", "#4a2f22",
          "#5a2433", "#3b4a2a", "#7d5a3a", "#3a2a1e", "#594326"]
GILT = np.array([0.86, 0.68, 0.36])
WOOD = "#2a1a10"
WOOD_EDGE = "#3d2716"


def hexrgb(h):
    return tuple(int(h[i : i + 2], 16) for i in (1, 3, 5))


def to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.clip(c, 0, None), 1 / 2.4) - 0.055)


def shelves(w, h, s, rng):
    """The bookcases, flat-lit: bays of books between uprights, shelf after shelf, edge to edge."""
    img = Image.new("RGB", (w, h), hexrgb("#120b07"))
    d = ImageDraw.Draw(img)
    bay = int(s * 0.36)
    post = int(s * 0.022)
    row = int(s * 0.17)
    board = max(6, int(s * 0.014))
    x0 = -int(rng.random() * bay)
    y_top = -int(row * 0.35)
    for bx in range(x0, w + bay, bay + post):
        d.rectangle([bx - post, 0, bx, h], fill=hexrgb(WOOD))
        d.rectangle([bx - post, 0, bx - post + max(2, post // 5), h], fill=hexrgb(WOOD_EDGE))
        for ry in range(y_top, h + row, row + board):
            # The back of the case shows in the gaps, darker than the books
            d.rectangle([bx, ry, bx + bay, ry + row], fill=hexrgb("#0c0704"))
            x = bx + int(rng.random() * s * 0.01)
            while x < bx + bay - 4:
                bw = int(s * (0.012 + rng.random() ** 1.6 * 0.024))
                if x + bw > bx + bay:
                    break
                if rng.random() < 0.05:
                    x += int(bw * 1.4)  # a gap where a book's been taken out
                    continue
                bh = int(row * (0.62 + rng.random() * 0.33))
                top = ry + row - bh
                base = np.array(hexrgb(SPINES[rng.integers(len(SPINES))])) / 255
                base = base * (0.75 + rng.random() * 0.45)
                # A spine is round: dark at both edges, a soft highlight a third of the way across
                xs = np.linspace(0, 1, bw)
                shade = 0.55 + 0.6 * np.exp(-(((xs - 0.35) / 0.32) ** 2)) - 0.25 * (xs**6)
                strip = np.clip(base[None, :] * shade[:, None], 0, 1)
                col = (strip * 255).astype(np.uint8)
                spine = np.repeat(col[None, :, :], bh, axis=0)
                # Gilt bands near the head and the foot on about half the books
                if rng.random() < 0.55:
                    for frac in (0.1, 0.16, 0.86):
                        if frac == 0.16 and rng.random() < 0.5:
                            continue
                        by = int(bh * frac)
                        band = max(2, int(s * 0.003))
                        gilt = np.clip(GILT[None, :] * shade[:, None] * 0.9, 0, 1)
                        spine[by : by + band] = (gilt * 255).astype(np.uint8)[None, :, :]
                # A dark label block on a few
                if rng.random() < 0.2:
                    ly = int(bh * 0.3)
                    spine[ly : ly + int(bh * 0.12), int(bw * 0.2) : int(bw * 0.8)] = (
                        spine[ly : ly + int(bh * 0.12), int(bw * 0.2) : int(bw * 0.8)] * 0.55
                    ).astype(np.uint8)
                img.paste(Image.fromarray(spine), (x, top))
                x += bw + (1 if rng.random() < 0.6 else 0)
            # The shelf board, lit along its front edge
            d.rectangle([bx, ry + row, bx + bay, ry + row + board], fill=hexrgb(WOOD))
            d.rectangle([bx, ry + row, bx + bay, ry + row + max(2, board // 4)], fill=hexrgb(WOOD_EDGE))
    return img


def lamp(w, h, s, lx, ly):
    """The hanging lamp, drawn on its own layer: a green glass dome with a brass rim and cap, on a chain from the top."""
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    r = s * 0.085
    # Chain
    link = max(3, int(s * 0.006))
    for y in range(0, int(ly - r * 0.62), link * 2):
        d.ellipse([lx - link * 0.6, y, lx + link * 0.6, y + link * 1.6], outline=(120, 90, 44, 255), width=max(1, link // 3))
    # Brass cap
    d.rounded_rectangle([lx - r * 0.16, ly - r * 0.7, lx + r * 0.16, ly - r * 0.5], radius=r * 0.05, fill=(150, 112, 52, 255))
    # Green glass dome, a half-ellipse, lighter on the side the room light catches
    dome = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dome)
    dd.pieslice([lx - r, ly - r * 0.6, lx + r, ly + r * 0.6], 180, 360, fill=(26, 92, 58, 255))
    dome_a = np.array(dome).astype(np.float64)
    yy, xx = np.mgrid[0:h, 0:w]
    sheen = np.exp(-(((xx - (lx - r * 0.35)) / (r * 0.35)) ** 2 + ((yy - (ly - r * 0.32)) / (r * 0.18)) ** 2))
    dome_a[..., :3] += sheen[..., None] * np.array([90, 170, 120])
    dome_a[..., :3] = np.clip(dome_a[..., :3], 0, 255)
    layer = Image.alpha_composite(layer, Image.fromarray(dome_a.astype(np.uint8)))
    d = ImageDraw.Draw(layer)
    # Brass rim along the bottom of the shade
    d.rectangle([lx - r * 1.02, ly - r * 0.03, lx + r * 1.02, ly + r * 0.05], fill=(170, 128, 60, 255))
    # The bulb's glow under the rim
    d.ellipse([lx - r * 0.55, ly - r * 0.02, lx + r * 0.55, ly + r * 0.22], fill=(255, 214, 140, 255))
    return layer


def render(w, h, tall, seed=SEED, lamp_at=None, scale=None):
    rng = np.random.default_rng(seed)
    s = scale or min(w, h) * (1.15 if tall else 1.0)
    base = shelves(w, h, s, rng)
    lx, ly = (0.74 * w, 0.11 * h) if tall else (0.8 * w, 0.17 * h)
    if lamp_at:
        lx, ly = lamp_at[0] * w, lamp_at[1] * h

    img = to_lin(np.asarray(base).astype(np.float64) / 255)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    # The pool of light under the lamp, warm, falling away with distance; a little cool light from the room
    dx, dy = (xx - lx) / s, (yy - (ly + s * 0.08)) / s
    dist2 = dx**2 + (dy * 1.15) ** 2
    pool = 1.0 / (1.0 + dist2 / 0.04) ** 1.25
    warm = np.array([1.0, 0.74, 0.42])
    light = warm[None, None, :] * (pool[..., None] * 1.6) + np.array([0.18, 0.2, 0.22])[None, None, :] * 0.05
    # Brighter below the lamp than above it: the dome hides the bulb from the ceiling
    above = np.clip((ly - yy) / (s * 0.25), 0, 1)
    light *= (1 - 0.6 * above)[..., None]
    img = img * light

    # Lay the lamp on, then the soft halo its bulb throws into the air
    lamp_l = lamp(w, h, s, lx, ly)
    la = np.asarray(lamp_l).astype(np.float64) / 255
    img = img * (1 - la[..., 3:4]) + to_lin(la[..., :3]) * la[..., 3:4] * 0.9
    halo = np.exp(-(((xx - lx) / (s * 0.2)) ** 2 + ((yy - (ly + s * 0.04)) / (s * 0.13)) ** 2))
    img += halo[..., None] * np.array([0.05, 0.03, 0.012])

    # Darker toward the edges and much darker toward the bottom: the room goes on into the dark
    vx = (xx / w - 0.5) * 2
    vy = yy / h
    img *= (1 - 0.35 * vx**2)[..., None] * (1 - 0.55 * vy**1.6)[..., None]

    # The brightest books under the lamp come out at MAX_LUM, and everything else in proportion, so the pool of light
    # stays a pool; then hold every pixel under MAX_LUM, keeping its colour (the lamp's glass and bulb)
    lum = img @ np.array([0.2126, 0.7152, 0.0722])
    img *= MAX_LUM / np.percentile(lum, 99.3)
    lum = img @ np.array([0.2126, 0.7152, 0.0722])
    scale = np.minimum(1.0, MAX_LUM / np.maximum(lum, 1e-6))
    img = img * scale[..., None]
    out = np.clip(to_srgb(img), 0, 1)
    im = Image.fromarray((out * 255).round().astype(np.uint8))
    return im.filter(ImageFilter.GaussianBlur(0.6))


def save(im, name, quality, size=None):
    if size:
        im = im.resize(size, Image.LANCZOS)
    path = os.path.join(OUT, name)
    im.save(path, quality=quality, method=6)
    print(name, os.path.getsize(path) // 1024, "KB")


def main():
    wide = render(1920, 1080, False)
    save(wide, "readingroom-wide.webp", 72)
    # The card, drawn at its own size: the card shows only the left part of it, and its little mock panel covers the
    # middle, so the lamp hangs near the left edge, in the gap beside the panel
    save(render(640, 200, False, lamp_at=(0.055, 0.42), scale=270), "readingroom-card.webp", 70)
    save(render(1080, 1920, True), "readingroom-tall.webp", 72)


if __name__ == "__main__":
    main()
