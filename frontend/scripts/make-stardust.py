"""Draws the Stardust theme's glitter: the frosted grain of a sandblasted black watch case, and three layers of
brighter flecks like the specks in a blue aventurine dial.

Writes frontend/public/skins/stardust-frost.svg (the fine grain, always shown) and stardust-spark-a/b/c.svg (bright
flecks, each layer a different set). Only public/skins/stardust.css uses them (fetched only by people wearing
Stardust), so nobody else downloads them; the shop card has a small copy (make-card-previews.py).
components/StardustSky.tsx fades the three spark layers in and out as the page moves, so a
different set of flecks catches the light at each angle, the way real glitter does. Each tile is a different size
so their repeats never line up. Same seed, same picture: change the seed or the numbers below and run it again.

    python3 frontend/scripts/make-stardust.py
"""
import math
import os
import random

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")


def dots(rng, w, h, n, widths, colors, alphas):
    """Round dots as zero-length strokes (much smaller than <circle>s), grouped by size, color and opacity."""
    groups = {}
    for _ in range(n):
        key = (rng.choice(widths), rng.choice(colors), rng.choice(alphas))
        x, y = rng.uniform(0, w), rng.uniform(0, h)
        groups.setdefault(key, []).append(f"M{x:.1f} {y:.1f}h0")
    out = []
    for (sw, color, alpha), parts in sorted(groups.items()):
        out.append(
            f'<path d="{"".join(parts)}" stroke="{color}" stroke-opacity="{alpha}" stroke-width="{sw}" '
            f'stroke-linecap="round" fill="none"/>'
        )
    return "".join(out)


def glint(x, y, r):
    """The odd fleck that catches the light square on: a bright point in a small soft halo. No drawn star shapes:
    on a repeating tile they line up into a grid you can see, and real glitter has none."""
    return (
        f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r * 3.2:.1f}" fill="url(#h)"/>'
        f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.2f}" fill="#ffffff"/>'
    )


def svg(w, h, body, defs=""):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f"{defs}{body}</svg>\n"
    )


HALO = (
    '<defs><radialGradient id="h"><stop offset="0" stop-color="#dfe6ff" stop-opacity="0.7"/>'
    '<stop offset="0.35" stop-color="#8ea4ff" stop-opacity="0.18"/>'
    '<stop offset="1" stop-color="#6f86ff" stop-opacity="0"/></radialGradient></defs>'
)


def frost():
    rng = random.Random(1977)
    w = h = 320
    # Dense, dim, cool grey grain: what makes the black read as frosted metal rather than flat paint
    grain = dots(
        rng, w, h, 1500,
        widths=(0.7, 0.9, 1.1),
        colors=("#8f98b8", "#a9b2d0", "#6c7799"),
        alphas=(0.16, 0.24, 0.32),
    )
    # A sprinkle of faint blue flecks in the grain, the aventurine's color
    blue = dots(
        rng, w, h, 160,
        widths=(0.9, 1.2),
        colors=("#7f96ff", "#a3b4ff"),
        alphas=(0.35, 0.5),
    )
    return svg(w, h, grain + blue)


def sparks(seed, size):
    rng = random.Random(seed)
    w = h = size
    # About the same density whatever the tile's size
    n = round(95 * (size / 420) ** 2)
    flecks = dots(
        rng, w, h, n,
        widths=(1.1, 1.5, 1.9),
        colors=("#ffffff", "#e3e9ff", "#b4c3ff", "#8da2ff"),
        alphas=(0.7, 0.9, 1),
    )
    glints = "".join(
        glint(rng.uniform(12, w - 12), rng.uniform(12, h - 12), rng.uniform(1.1, 1.9)) for _ in range(8)
    )
    return svg(w, h, flecks + glints, HALO)


def main():
    os.makedirs(OUT, exist_ok=True)
    files = {
        "stardust-frost.svg": frost(),
        "stardust-spark-a.svg": sparks(11, 720),
        "stardust-spark-b.svg": sparks(23, 660),
        "stardust-spark-c.svg": sparks(37, 780),
    }
    for name, text in files.items():
        with open(os.path.join(OUT, name), "w") as f:
            f.write(text)
        print(f"{name}: {len(text) / 1024:.1f} KB")


if __name__ == "__main__":
    main()
