"""Draws the Storm theme's sky: a thundercloud deck in gunmetal teal, lit from inside the way lightning lights a storm.

The clouds are a billowing density field (fractal noise, warped by more noise so the shapes roll and curl instead of
looking like static), hanging from the top of the screen and breaking up toward the middle, with ragged rain shafts
falling from their base. They're shaded like the polished teal slide they were inspired by: dark gunmetal bodies with
a cold cyan rim wherever an edge faces the light below.

Two copies of each picture are drawn from the same clouds:
- storm-*.webp, the sky as it always looks (the page's background, in public/skins/storm.css)
- storm-lit-*.webp, the same sky in the instant a bolt lights it up. components/StormSky.tsx fades this one in and
  out over the dark one when lightning strikes, which only changes its opacity, so the graphics card does it without
  repainting the page.

Each comes wide (computers) and tall (phones); only the one that fits is downloaded, and only by people wearing Storm.
Also writes storm-card.webp, the shop card's small preview (under 10 KB). Same seed, same sky: change the seed or the
numbers below and run it again. Needs numpy, scipy and Pillow.

    python3 frontend/scripts/make-storm.py
"""
import os

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
SEED = 7
# The brightest the resting sky gets (relative luminance): --ink-3, #8eb0b7, keeps 4.5:1 on it
MAX_LUM = 0.036


def lattice(rng, n):
    return rng.random((n, n))


def noise(grid, x, y):
    """Smooth value noise: a random lattice read back with cubic interpolation, wrapping at its edges."""
    n = grid.shape[0]
    return map_coordinates(grid, [y % n, x % n], order=3, mode="grid-wrap")


def fbm(grids, x, y, octaves=6, gain=0.52):
    out = np.zeros_like(x)
    amp, freq, total = 1.0, 1.0, 0.0
    for i in range(octaves):
        out += amp * noise(grids[i], x * freq + i * 17.3, y * freq - i * 9.1)
        total += amp
        amp *= gain
        freq *= 2.03
    return out / total


def smoothstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = t[..., None]
    return a * (1 - t) + b * t


def hexrgb(h):
    return np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], dtype=np.float64) / 255


def render(w, h, tall):
    rng = np.random.default_rng(SEED)
    grids = [lattice(rng, 64) for _ in range(8)]
    warp_a = [lattice(rng, 64) for _ in range(8)]
    warp_b = [lattice(rng, 64) for _ in range(8)]

    # The clouds are sized to the screen's short side, so a phone and a computer see the same size of billow
    short = min(w, h)
    scale = 2.3 / short
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    x, y = xs * scale, ys * scale
    v = ys / h  # 0 at the top, 1 at the bottom

    # Rolling shapes: read the noise at a point pushed around by two other noise fields (domain warping)
    qx = fbm(warp_a, x * 0.7, y * 0.7, 5)
    qy = fbm(warp_b, x * 0.7 + 5.2, y * 0.7 + 1.3, 5)
    d = fbm(grids, x * 1.1 + 1.9 * qx, y * 1.6 + 1.9 * qy, 7, 0.5)

    # The deck hangs from the top and breaks into scattered lumps by the middle; on a phone it ends higher up, since
    # the screen is taller. Its lower edge is ragged (pushed around by the warp field).
    base = 0.42 if tall else 0.56
    deck = 1 - smoothstep(0.0, base, v + (qx - 0.5) * 0.3)
    density = smoothstep(0.42, 0.78, d + deck * 0.42 - 0.08 + smoothstep(0.22, 0.0, v) * 0.16)
    # Low scud near the bottom stays faint, so the page's lower half is calm
    density *= 1 - smoothstep(0.6, 1.0, v) * 0.55

    # Lit from below, as by lightning under the deck: a point is bright where the cloud just under it is thinner
    # (an underside facing the light), at a fine and a broad scale so billows get both a crisp lip and a soft glow
    soft = gaussian_filter(density, 3)
    broad = gaussian_filter(density, 14)
    k1, k2 = int(short * 0.012), int(short * 0.04)
    under1 = np.clip(soft - np.roll(soft, -k1, axis=0), 0, 1)
    under2 = np.clip(broad - np.roll(broad, -k2, axis=0), 0, 1)
    under1[-k1:] = 0
    under2[-k2:] = 0
    rim = np.clip(under1 * 2.6, 0, 1)
    glow = np.clip(under2 * 2.0, 0, 1)
    # Thin cyan line on the brightest lips, like the polished edges of the slide
    rim_hot = smoothstep(0.45, 0.9, rim)

    # Inside the deck, a few pockets glow faintly, as if lightning were flickering deep in the cloud
    pockets = np.zeros_like(v)
    for px, py, r, s in [(0.2, 0.18, 0.16, 1.0), (0.72, 0.12, 0.17, 0.75), (0.5, 0.34, 0.12, 0.6), (0.92, 0.36, 0.1, 0.5)]:
        if tall:
            py *= 0.75
        dx = (xs / w - px) * (w / short)
        dy = (ys / h - py) * (h / short)
        pockets += s * np.exp(-(dx * dx + dy * dy) / (2 * r * r))
    pockets *= gaussian_filter(density, 10)

    # Colors: the night sky, gunmetal teal cloud bodies, and the cyan of the light
    sky_top, sky_bottom = hexrgb("#071216"), hexrgb("#030709")
    body_dark, body_light = hexrgb("#08131a"), hexrgb("#142a31")
    rim_col, hot_col = hexrgb("#2b6672"), hexrgb("#8be3f0")
    glow_col = hexrgb("#1c5562")
    rng_grain = np.random.default_rng(SEED + 1)
    grain = (rng_grain.random((h, w, 1)) - 0.5) * (2.4 / 255)

    def paint(lit):
        sky = mix(sky_top, sky_bottom, smoothstep(0.0, 1.0, v))
        # Cloud bodies: darker where the cloud is thick, as a storm's base is, lighter on the thin tops
        thick = gaussian_filter(density, 20)
        body = mix(body_light, body_dark, smoothstep(0.35, 1.0, thick))
        img = mix(sky, body, density)
        if lit:
            # The instant of the strike: the whole deck lights from inside, brightest in the pockets, and the rims
            # flare
            inner = np.clip(pockets * 1.3 + density * 0.45, 0, 1.3)
            img = img + glow_col * inner[..., None] * 1.1 + hexrgb("#0b252c") * (1 - density)[..., None] * smoothstep(0.0, 0.7, 1 - v)[..., None]
            img = img + rim_col * (rim * 1.4 + glow * 1.2)[..., None] + hot_col * rim_hot[..., None] * 0.75
        else:
            img = img + glow_col * (pockets * 0.3)[..., None]
            img = img + rim_col * (rim * 0.5 + glow * 0.35)[..., None] + hot_col * rim_hot[..., None] * 0.16
        img = np.clip(img + grain, 0, 1)
        if not lit:
            # The sky at rest stays dark enough that --ink-3 (public/skins/storm.css) keeps 4.5:1 on its brightest
            # edge, by easing the few brightest pixels down rather than clipping them, so the rims keep their shape.
            # The lit copy only shows for an instant during a strike.
            lin = np.where(img <= 0.04045, img / 12.92, ((img + 0.055) / 1.055) ** 2.4)
            lum = lin @ np.array([0.2126, 0.7152, 0.0722])
            eased = MAX_LUM * np.tanh(lum / MAX_LUM)
            img = img * (np.minimum(1, eased / np.maximum(lum, 1e-6)) ** (1 / 2.4))[..., None]
        return img

    return paint(False), paint(True)


def save(arr, name, quality):
    path = os.path.join(OUT, name)
    Image.fromarray((arr * 255).round().astype(np.uint8)).save(path, quality=quality, method=6)
    print(name, os.path.getsize(path) // 1024, "KB")


def main():
    for label, (w, h), tall in [("wide", (1920, 1080), False), ("tall", (1080, 1920), True)]:
        dark, lit = render(w, h, tall)
        save(dark, f"storm-{label}.webp", 70)
        save(lit, f"storm-lit-{label}.webp", 66)
        if label == "wide":
            # The shop card: the top band of the sky as it lights up, cut to the card (320 x 100 at twice that)
            card = Image.fromarray((lit * 0.55 + dark * 0.45).__mul__(255).round().astype(np.uint8))
            card = card.crop((0, 0, 1920, 600)).resize((640, 200), Image.LANCZOS)
            path = os.path.join(OUT, "storm-card.webp")
            card.save(path, quality=60, method=6)
            print("storm-card.webp", os.path.getsize(path) // 1024, "KB")


if __name__ == "__main__":
    main()
