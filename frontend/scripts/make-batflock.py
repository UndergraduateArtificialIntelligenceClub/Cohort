"""Draws the Bat Flock theme's shop card, 320 x 100 (the size pages/shop-looks.css shows it at), in two layers:

- public/skins/batflock-night.webp: the night under the flock, one frame of the theme's own sky, rendered by the
  same shader the app uses (src/components/batFlockShaders.ts, read straight from that file), at one and a half
  times the card's size. The moon hangs in the strip right of the card's little panel. Needs Google Chrome (or set
  CHROME to a Chromium-based browser) and Pillow. Run it after changing the shader.
- public/skins/batflock-card.svg: the flock across it, which flies on when you point at the card. The bat is the
  same shape the theme's flock draws (wing() and batPath() in src/components/BatFlockSky.tsx): seen from the front,
  wingspan 2, flap from -1 (wings down) to 1 (wings up). Change the two together.

Each file has to stay under 10 KB, like every theme's card picture.

    python3 frontend/scripts/make-batflock.py
"""
import json
import math
import os
import random
import re
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SKINS = os.path.join(HERE, "..", "public", "skins")
SHADERS = os.path.join(HERE, "..", "src", "components", "batFlockShaders.ts")
OUT = os.path.join(SKINS, "batflock-card.svg")
W, H = 320, 100
# The night is laid out as if on a 480 x 150 screen and drawn at two thirds of its size, so a card this small still
# shows the moon's craters. The moon: centre and radius on that screen. The card is narrower than the
# picture in most places it's shown, so the picture is pinned to the card's right edge (shop-looks.css) and the moon
# hangs near it, right of the little panel and just under its nav.
LAYOUT = (480, 150)
MOON = (461, 50, 16)

PAGE = """<!doctype html><style>html,body{margin:0;background:#000}canvas{display:block;width:%(w)dpx;height:%(h)dpx}</style>
<canvas id="c" width="%(pw)d" height="%(ph)d"></canvas><script>
const S=%(shaders)s;
const cv=document.getElementById('c'),gl=cv.getContext('webgl',{antialias:false,preserveDrawingBuffer:true});
const p=gl.createProgram();for(const [t,src] of [[gl.VERTEX_SHADER,S.VS],[gl.FRAGMENT_SHADER,S.FS]]){
  const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw gl.getShaderInfoLog(s);gl.attachShader(p,s)}
gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);gl.useProgram(p);
const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
const u=n=>gl.getUniformLocation(p,n);gl.viewport(0,0,cv.width,cv.height);
gl.uniform2f(u('uRes'),cv.width,cv.height);gl.uniform2f(u('uCss'),%(cw)d,%(ch)d);gl.uniform1f(u('uT'),40);
gl.uniform2f(u('uCol'),1e5,-1e5);gl.uniform1f(u('uCeil'),.066);gl.uniform1f(u('uHot'),1);
gl.uniform3f(u('uMoon'),%(mx)s,%(my)s,%(mr)s);gl.uniform1f(u('uMoonHot'),1);gl.uniform4f(u('uLight'),%(lx)s,%(ly)s,%(lr)s,.8);gl.uniform1f(u('uMoonSurface'),1);
gl.drawArrays(gl.TRIANGLES,0,3);
</script>"""


def wing(flap):
    span = 1 - 0.28 * abs(flap)
    tip = (span, -0.04 - 0.6 * flap)
    wrist = (0.47 * span, -0.2 - 0.28 * flap)
    edge = [(0.8 * span, 0.09 - 0.42 * flap), (0.56 * span, 0.17 - 0.27 * flap), (0.31 * span, 0.2 - 0.13 * flap), (0.07, 0.15)]
    curves = [((0.24 * span, wrist[1] - 0.1), wrist), ((0.74 * span, (wrist[1] + tip[1]) / 2 - 0.07), tip)]
    frm = tip
    for to in edge:
        mid = ((frm[0] + to[0]) / 2, (frm[1] + to[1]) / 2)
        curves.append(((mid[0] + (wrist[0] - mid[0]) * 0.3, mid[1] + (wrist[1] - mid[1]) * 0.3), to))
        frm = to
    return (0.07, -0.1), curves


def n(v):
    # Short numbers keep the file small
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def bat_path(flap):
    start, curves = wing(flap)
    d = [f"M{n(start[0])} {n(start[1])}"] + [f"Q{n(c[0])} {n(c[1])} {n(e[0])} {n(e[1])}" for c, e in curves] + ["Z"]
    ends = [start] + [e for _, e in curves]
    d.append(f"M{n(-ends[-1][0])} {n(ends[-1][1])}")
    for i in range(len(curves) - 1, -1, -1):
        c = curves[i][0]
        d.append(f"Q{n(-c[0])} {n(c[1])} {n(-ends[i][0])} {n(ends[i][1])}")
    d.append("Z")
    # Body, head and ears
    d.append("M0 -.16a.085 .19 0 1 1 0 .38a.085 .19 0 1 1 0-.38Z")
    d.append("M0 -.225a.075 .075 0 1 1 0 .15a.075 .075 0 1 1 0-.15Z")
    d.append("M.015 -.19L.07 -.32L.072 -.16ZM-.072 -.16L-.07 -.32L-.015 -.19Z")
    return "".join(d)


def chrome():
    for path in (
        os.environ.get("CHROME"),
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
    ):
        if path and os.path.exists(path):
            return path
    raise SystemExit("Chrome not found: set CHROME to its path")


def night():
    from PIL import Image

    src = open(SHADERS).read()
    # The exported shaders are built from the ones above them (${COMMON}), so fill those in as they're read
    shaders = {}
    for name, _, body in re.findall(r"(?:export )?const (\w+) =\s*([`\"])(.*?)\2;", src, re.S):
        shaders[name] = re.sub(r"\$\{(\w+)\}", lambda m: shaders[m.group(1)], body)
    if {"VS", "FS"} - shaders.keys():
        raise SystemExit("Couldn't read VS and FS from batFlockShaders.ts")
    with tempfile.TemporaryDirectory() as tmp:
        page = os.path.join(tmp, "night.html")
        png = os.path.join(tmp, "night.png")
        with open(page, "w") as f:
            # The flock's light, low on the left, where the card's bats come up from
            f.write(PAGE % {"w": W, "h": H, "pw": W * 2, "ph": H * 2, "cw": LAYOUT[0], "ch": LAYOUT[1],
                            "shaders": json.dumps(shaders), "mx": MOON[0], "my": MOON[1], "mr": MOON[2],
                            "lx": 20, "ly": 150, "lr": 300})
        subprocess.run(
            [chrome(), "--headless=new", "--hide-scrollbars", f"--user-data-dir={tmp}/profile", f"--window-size={W},{H}",
             "--force-device-scale-factor=2", "--virtual-time-budget=3000", f"--screenshot={png}", f"file://{page}"],
            check=True, capture_output=True,
        )
        out = os.path.join(SKINS, "batflock-night.webp")
        card = Image.open(png).convert("RGB").resize((W * 3 // 2, H * 3 // 2), Image.LANCZOS)
        card.save(out, quality=85, method=6)
        size = os.path.getsize(out)
        print("batflock-night.webp", round(size / 1024, 1), "KB")
        if size > 10 * 1024:
            raise SystemExit("batflock-night.webp is over 10 KB: lower the quality above")


def main():
    night()
    random.seed(7)
    # Three wing poses, each a path in <defs>, reused by every bat
    poses = {"u": 0.8, "m": 0.1, "d": -0.7}
    defs = "".join(f'<path id="{k}" d="{bat_path(f)}"/>' for k, f in poses.items())
    bats = []
    # A stream rising from the bottom left of the card to the top right, far ones first. The card shows about the
    # left 264 px of the picture, and its little panel covers the middle (45 to 219), so most bats fly in the
    # strips either side of it, low on the left and higher on the right, as if the flock passes behind the panel.
    spots = [(random.uniform(4, 42), random.uniform(44, 90)) for _ in range(8)]
    spots += [(random.uniform(222, 262), random.uniform(28, 84)) for _ in range(8)]
    spots += [(random.uniform(50, 215), random.uniform(86, 98)) for _ in range(3)]
    for x, y in spots:
        bats.append((random.random() ** 1.3, x, y, random.choice(list(poses))))
    bats.sort()
    body = []
    for z, x, y, pose in bats:
        size = 8 + 18 * z ** 1.2
        r = size / 2
        bank = -0.12 + random.uniform(-0.1, 0.1)
        far = (42, 23, 72)
        near = (5, 2, 9)
        fill = "#%02x%02x%02x" % tuple(round(f + (q - f) * z) for f, q in zip(far, near))
        t = f'translate({n(x)} {n(y)}) rotate({n(math.degrees(bank))}) scale({n(r)})'
        if z > 0.42:
            # Violet light on its top edge, as in the app
            body.append(f'<use href="#{pose}" fill="#cea8ff" opacity="{n(0.3 + 0.5 * (z - 0.42) / 0.58)}" transform="translate({n(x)} {n(y - 0.06 * r)}) rotate({n(math.degrees(bank))}) scale({n(r)})"/>')
        body.append(f'<use href="#{pose}" fill="{fill}" opacity="{n(0.62 + 0.38 * z)}" transform="{t}"/>')
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}"><defs>{defs}</defs>{"".join(body)}</svg>'
    with open(OUT, "w") as f:
        f.write(svg)
    print("batflock-card.svg", len(svg.encode()), "bytes")


if __name__ == "__main__":
    main()
