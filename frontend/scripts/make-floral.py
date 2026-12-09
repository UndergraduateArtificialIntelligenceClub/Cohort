"""Draws the Floral theme's pattern: silver baroque scrollwork (vines that wrap around the tile, scrolls curling off
them, acanthus leaves, hairline tendrils and beads), with a pale highlight under every shape for an engraved look.

Writes frontend/public/skins/floral-light.svg and floral-dark.svg. Only public/skins/floral.css uses them (fetched
only by people wearing Floral), so nobody else downloads them; the shop card has a small copy
(make-card-previews.py, run it after this). Same seed, same picture: change the seed or the
numbers below and run it again.

    python3 frontend/scripts/make-floral.py
"""
import math
import os
import random
import re

W = H = 400

def catmull(pts, closed=False):
    """Smooth path through points (Catmull-Rom -> cubic Bezier)."""
    if closed:
        p = [pts[-1]] + pts + [pts[0], pts[1]]
    else:
        p = [pts[0]] + pts + [pts[-1]]
    d = f"M{p[1][0]:.1f} {p[1][1]:.1f}"
    for i in range(1, len(p) - 2):
        x0, y0 = p[i - 1]; x1, y1 = p[i]; x2, y2 = p[i + 1]; x3, y3 = p[i + 2]
        c1 = (x1 + (x2 - x0) / 6, y1 + (y2 - y0) / 6)
        c2 = (x2 - (x3 - x1) / 6, y2 - (y3 - y1) / 6)
        d += f"C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {x2:.1f} {y2:.1f}"
    if closed:
        d += "Z"
    return d


def spiral(cx, cy, r_out, turns, a0, sign, n=32):
    """Points spiralling inward from radius r_out at angle a0."""
    pts = []
    for i in range(n + 1):
        t = i / n
        r = r_out * (1 - 0.82 * t) ** 1.25
        a = a0 + sign * turns * 2 * math.pi * t
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def scroll_line(p0, p1, bend, curl0, curl1, n=60):
    """A C/S scroll: a curve from p0 to p1 that coils into spirals at both ends.
    bend: sideways bow (fraction of length; sign = side). curlX: (radius, turns, sign) or None."""
    (x0, y0), (x1, y1) = p0, p1
    dx, dy = x1 - x0, y1 - y0
    L = math.hypot(dx, dy)
    nx, ny = -dy / L, dx / L
    body = []
    for i in range(n + 1):
        t = i / n
        # S-curve when bend is a tuple (two bows), C-curve otherwise
        if isinstance(bend, tuple):
            off = L * (bend[0] * math.sin(math.pi * t) * (1 - t) * 2 + bend[1] * math.sin(math.pi * t) * t * 2)
        else:
            off = L * bend * math.sin(math.pi * t)
        body.append((x0 + dx * t + nx * off, y0 + dy * t + ny * off))
    pts = body
    if curl1:
        r, turns, sign = curl1
        # tangent at end
        tx, ty = body[-1][0] - body[-2][0], body[-1][1] - body[-2][1]
        tl = math.hypot(tx, ty); tx, ty = tx / tl, ty / tl
        # centre of the spiral sits to one side of the end
        cx, cy = body[-1][0] + sign * -ty * r, body[-1][1] + sign * tx * r
        a0 = math.atan2(body[-1][1] - cy, body[-1][0] - cx)
        pts = pts + spiral(cx, cy, r, turns, a0, sign)[1:]
    if curl0:
        r, turns, sign = curl0
        tx, ty = body[0][0] - body[1][0], body[0][1] - body[1][1]
        tl = math.hypot(tx, ty); tx, ty = tx / tl, ty / tl
        cx, cy = body[0][0] + sign * -ty * r, body[0][1] + sign * tx * r
        a0 = math.atan2(body[0][1] - cy, body[0][0] - cx)
        pts = list(reversed(spiral(cx, cy, r, turns, a0, sign)[1:])) + pts
    return pts


def tapered(pts, w_max, w_min=0.25, peak=0.45):
    """Fill shape of a brush stroke along pts: thick near `peak`, thin at both ends."""
    n = len(pts)
    left, right = [], []
    for i in range(n):
        a = pts[max(i - 1, 0)]; b = pts[min(i + 1, n - 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        tl = math.hypot(tx, ty) or 1
        nx, ny = -ty / tl, tx / tl
        t = i / (n - 1)
        # smooth bump peaking at `peak`
        if t < peak:
            k = math.sin(math.pi / 2 * t / peak)
        else:
            k = math.cos(math.pi / 2 * (t - peak) / (1 - peak))
        w = w_min + (w_max - w_min) * max(k, 0) ** 1.3
        left.append((pts[i][0] + nx * w / 2, pts[i][1] + ny * w / 2))
        right.append((pts[i][0] - nx * w / 2, pts[i][1] - ny * w / 2))
    poly = left + list(reversed(right))
    return catmull(poly[::2] + [poly[-1]], closed=True)


def leaf(x, y, ang, length, width, curl):
    """Acanthus-ish leaf: a teardrop with a hooked tip, pointing along ang."""
    pts = []
    n = 18
    for i in range(n + 1):
        t = i / n
        r = math.sin(math.pi * t) ** 0.8 * width * (1 - 0.35 * t)
        pts.append((t * length, r))
    tip = (length + curl * width * 0.6, -curl * width * 0.9)
    outline = pts + [tip] + [(px, -py * 0.55) for px, py in reversed(pts)]
    ca, sa = math.cos(ang), math.sin(ang)
    out = [(x + px * ca - py * sa, y + px * sa + py * ca) for px, py in outline]
    return catmull(out[::3], closed=True)


def tendril(x, y, ang, length, sign):
    """A thin hairline that curls at its end."""
    ex, ey = x + math.cos(ang) * length, y + math.sin(ang) * length
    return scroll_line((x, y), (ex, ey), 0.18 * sign, None, (length * 0.22, 1.25, sign), n=24)


def point_at(pts, t):
    i = min(int(t * (len(pts) - 1)), len(pts) - 2)
    a, b = pts[i], pts[i + 1]
    return a, math.atan2(b[1] - a[1], b[0] - a[0])


def periodic_stem(y0, slope_tiles, amps, phases, x_from, x_to, n):
    """y = y0 + slope*x + sum A sin(2πkx/W + φ). Tiles seamlessly when slope*W is a multiple of H."""
    pts = []
    for i in range(n + 1):
        x = x_from + (x_to - x_from) * i / n
        y = y0 + slope_tiles * H * x / W
        for k, (A, ph) in enumerate(zip(amps, phases), start=1):
            y += A * math.sin(2 * math.pi * k * x / W + ph)
        pts.append((x, y))
    return pts


def calligraphic(pts, w0, w1, phase=0.0):
    """Stroke whose width swells and thins along its length, like an engraved line."""
    n = len(pts)
    left, right = [], []
    for i in range(n):
        a = pts[max(i - 1, 0)]; b = pts[min(i + 1, n - 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        tl = math.hypot(tx, ty) or 1
        nx, ny = -ty / tl, tx / tl
        t = i / (n - 1)
        w = w0 + (w1 - w0) * (0.5 + 0.5 * math.sin(2 * math.pi * 3 * t + phase))
        left.append((pts[i][0] + nx * w / 2, pts[i][1] + ny * w / 2))
        right.append((pts[i][0] - nx * w / 2, pts[i][1] - ny * w / 2))
    return catmull(left[::2] + list(reversed(right))[::2], closed=True)


def branch(px, py, ang, length, side, scale):
    """A scroll that leaves the stem and curls into a spiral at its end."""
    ex, ey = px + math.cos(ang) * length, py + math.sin(ang) * length
    curl = (length * 0.26, 1.35 + 0.3 * random.random(), side)
    return scroll_line((px, py), (ex, ey), 0.2 * side, None, curl, n=26)


def acanthus(x, y, ang, size, side):
    """Three overlapping lobes fanning out, the middle one longest, tips hooked the same way."""
    out = []
    for k, (da, L) in enumerate([(-0.45, 0.72), (0.0, 1.0), (0.45, 0.7)]):
        out.append(leaf(x, y, ang + da * side, size * L, size * 0.27, side * (0.7 + 0.2 * k)))
    return out


def rel(d):
    """Absolute M/C path from catmull() -> relative, shorter."""
    nums = [float(v) for v in re.findall(r"-?\d+\.?\d*", d)]
    cmds = re.findall(r"[MCZ]", d)
    out, k, cx, cy = "", 0, 0, 0
    for c in cmds:
        if c == "M":
            x, y = round(nums[k], 1), round(nums[k + 1], 1); k += 2
            out += f"M{x:g} {y:g}"; cx, cy = x, y
        elif c == "C":
            vals = [round(v, 1) for v in nums[k:k + 6]]; k += 6
            r = [vals[0] - cx, vals[1] - cy, vals[2] - cx, vals[3] - cy, vals[4] - cx, vals[5] - cy]
            out += "c" + " ".join(f"{round(v, 1):g}" for v in r).replace(" -", "-")
            cx, cy = vals[4], vals[5]
        else:
            out += "z"
    return out


def build4(c, seed=5, size=400):
    global W, H
    W = H = size
    random.seed(seed)
    stems = [
        (40, 1, (52, 20, 8), (0.0, 1.3, 0.4)),
        (250, 1, (46, 24, 6), (2.1, 0.4, 2.0)),
        (150, 0, (50, 22, 9), (1.0, 2.6, 0.9)),
        (330, 0, (34, 26, 6), (2.9, 1.7, 0.2)),
    ]
    layers = {"leaf": [], "hair": [], "branch": [], "stem": [], "ink": [], "dot": []}
    reach = []
    for si, (y0, slope, amps, phases) in enumerate(stems):
        base = periodic_stem(y0, slope, amps, phases, 0, W, 110)
        L_ = {k: [] for k in layers}
        L_["stem"].append(calligraphic(base, 1.3, 4.2 if si < 2 else 3.2, si))
        nb = 8 if si < 2 else 6
        for k in range(nb):
            t = (k + 0.3 + 0.4 * random.random()) / nb
            (px, py), a = point_at(base, t)
            side = 1 if (k + si) % 2 == 0 else -1
            big = k in ((2, 6) if si < 2 else (3,))
            L = (82 + 20 * random.random()) if big else (28 + 26 * random.random())
            br = branch(px, py, a - side * (0.8 + 0.3 * random.random()), L, -side, 1)
            (L_["ink"] if big else L_["branch"]).append(tapered(br, 6.4 if big else 3.6, 0.5, 0.22))
            (bx, by), ba = point_at(br, 0.42)
            sub = branch(bx, by, ba + side * 0.95, L * (0.36 if big else 0.45), side, 0.6)
            L_["branch"].append(tapered(sub, 2.6 if big else 1.9, 0.4, 0.3))
            if big:
                for tt, flip, frac in ((0.62, -1, 0.3), (0.28, 1, 0.22)):
                    (bx, by), ba = point_at(br, tt)
                    s2 = branch(bx, by, ba + flip * side * 1.0, L * frac, flip * side, 0.5)
                    L_["branch"].append(tapered(s2, 2.0, 0.4, 0.3))
                (lx, ly), la = point_at(br, 0.12)
                L_["leaf"].extend(acanthus(lx, ly, la + side * 1.25, 24, side))
                (hx, hy), ha = point_at(br, 0.85)
                L_["hair"].append(catmull(tendril(hx, hy, ha + side * 0.6, 22, -side)[::2]))
            L_["leaf"].extend(acanthus(px, py, a + side * 0.6 + (math.pi if random.random() < 0.5 else 0), 14 + 8 * random.random(), side))
            (hx, hy), ha = point_at(br, 0.7)
            L_["hair"].append(catmull(tendril(hx, hy, ha - side * 1.1, 12 + 10 * random.random(), side)[::2]))
            if k % 2 == 0:
                L_["hair"].append(catmull(tendril(px, py, a + side * 2.2, 18, -side)[::2]))
            if k % 3 == 1:
                ang = a + side * 1.9
                for d in range(6):
                    dd = d / 5
                    L_["dot"].append(f'<circle cx="{px + math.cos(ang) * (9 + 26 * dd):.0f}" cy="{py + math.sin(ang) * (9 + 26 * dd):.0f}" r="{1.9 - 1.2 * dd:.1f}"/>')
        for k in layers:
            layers[k].append(L_[k])
        ys = [p[1] for p in base]
        reach.append((min(ys) - 120, max(ys) + 120))

    def copies(si):
        lo, hi = reach[si]
        for dx in (-W, 0, W):
            for dy in (-H, 0, H):
                if hi + dy < 0 or lo + dy > H:
                    continue
                yield dx, dy

    defs = []
    for k, per in layers.items():
        for si, items in enumerate(per):
            if not items:
                continue
            if k == "dot":
                defs.append(f'<g id="{k}{si}">{"".join(items)}</g>')
            elif k == "hair":
                defs.append(f'<path id="{k}{si}" d="{"".join(rel(d) for d in items)}"/>')
            else:
                defs.append(f'<path id="{k}{si}" d="{"".join(rel(d) for d in items)}"/>')

    def layer(k, attrs, offset=(0, 0)):
        out = []
        for si, items in enumerate(layers[k]):
            if not items:
                continue
            for dx, dy in copies(si):
                x, y = dx + offset[0], dy + offset[1]
                pos = (f' x="{x:g}"' if x else "") + (f' y="{y:g}"' if y else "")
                out.append(f'<use href="#{k}{si}"{pos}/>')
        return f'<g {attrs}>{"".join(out)}</g>'

    hl = (-0.9, -0.9)
    body = [
        # pearl highlight first, a hair up and left of every shape, for the embossed look
        layer("leaf", f'fill="{c["hl"]}"', hl), layer("branch", f'fill="{c["hl"]}"', hl),
        layer("ink", f'fill="{c["hl"]}"', hl), layer("stem", f'fill="{c["hl"]}"', hl),
        layer("leaf", f'fill="{c["leaf"]}"'),
        layer("hair", f'fill="none" stroke="{c["line"]}" stroke-width=".9" stroke-linecap="round"'),
        layer("branch", f'fill="{c["mid"]}"'),
        layer("stem", f'fill="{c["dark"]}"'),
        layer("ink", f'fill="{c["ink"]}"'),
        layer("dot", f'fill="{c["dot"]}"'),
    ]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
            f'<defs>{"".join(defs)}</defs><g opacity="{c["op"]}">{"".join(body)}</g></svg>')


LIGHT4 = {"hl": "#ffffff", "leaf": "#cfd5dc", "line": "#a9b2bc", "mid": "#a6b0bb", "dark": "#8f99a5", "ink": "#6c7683", "dot": "#97a1ac", "op": 0.75}
DARK4 = {"hl": "#07090b", "leaf": "#20262c", "line": "#343c45", "mid": "#323a43", "dark": "#3b444e", "ink": "#4f5a66", "dot": "#3b444e", "op": 0.85}

if __name__ == "__main__":
    out = os.path.join(os.path.dirname(__file__), "..", "public", "skins")
    os.makedirs(out, exist_ok=True)
    for name, colors in (("floral-light", LIGHT4), ("floral-dark", DARK4)):
        with open(os.path.join(out, f"{name}.svg"), "w") as f:
            f.write(build4(colors, 5))
