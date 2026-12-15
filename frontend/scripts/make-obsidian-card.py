"""Draws the Obsidian theme's shop card: public/skins/obsidian-card.webp, 320 x 100 at one and a half times that
resolution, the size pages/shop-looks.css shows it at. Keep it under 10 KB, so opening the shop stays light (see
make-card-previews.py).

It's one frame of the theme's own glass, rendered by the same shader the app uses
(src/components/obsidianShaders.ts, read straight from that file), a little brighter than it shows under text. The
glass is laid out as if on a 720 x 225 screen and drawn at four ninths of its size, so a card this small still
shows a few flake scars and the ridges between them. Needs Google Chrome (or set CHROME to a Chromium-based browser)
and Pillow. Run it after changing the shader.

    python3 frontend/scripts/make-obsidian-card.py
"""
import json
import os
import re
import subprocess
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKINS = os.path.join(HERE, "..", "public", "skins")
SHADERS = os.path.join(HERE, "..", "src", "components", "obsidianShaders.ts")
W, H = 320, 100
# Where the light rig sits (uTilt): slid left of where it rests, so the softboxes cross the middle of the card
TILT = (0.55, 0.3)
# How bright: halfway between how the glass shows under text and beside the page, so the card's little nav and panel
# sit on it the way the app's do
HOT = 0.5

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
gl.uniform2f(u('uRes'),cv.width,cv.height);gl.uniform2f(u('uCss'),%(cw)d,%(ch)d);gl.uniform1f(u('uT'),0);
gl.uniform2f(u('uCol'),1e5,-1e5);gl.uniform1f(u('uCeil'),.066);gl.uniform1f(u('uHot'),%(hot)s);
gl.uniform2f(u('uTilt'),%(tx)s,%(ty)s);gl.uniform4fv(u('uS[0]'),new Float32Array(16));gl.drawArrays(gl.TRIANGLES,0,3);
</script>"""


def shaders():
    src = open(SHADERS).read()
    found = {name: body for name, _, body in re.findall(r"export const (\w+) =\s*([`\"])(.*?)\2;", src, re.S)}
    if {"VS", "FS"} - found.keys():
        raise SystemExit("Couldn't read VS and FS from obsidianShaders.ts")
    return found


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


def render(out_png, w, h, layout, tilt=TILT):
    """One frame, w x h CSS pixels at 2x, laid out as if the screen were layout (width, height)."""
    with tempfile.TemporaryDirectory() as tmp:
        page = os.path.join(tmp, "obsidian.html")
        with open(page, "w") as f:
            f.write(PAGE % {"w": w, "h": h, "pw": w * 2, "ph": h * 2, "cw": layout[0], "ch": layout[1],
                            "shaders": json.dumps(shaders()), "tx": tilt[0], "ty": tilt[1], "hot": HOT})
        subprocess.run(
            [chrome(), "--headless=new", "--hide-scrollbars", f"--user-data-dir={tmp}/profile", f"--window-size={w},{h}",
             "--force-device-scale-factor=2", "--virtual-time-budget=3000", f"--screenshot={out_png}", f"file://{page}"],
            check=True, capture_output=True,
        )


def main():
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "card.png")
        render(png, W, H, (720, 225))
        out = os.path.join(SKINS, "obsidian-card.webp")
        # Saved at one and a half times the card's size rather than twice, which is sharp enough, and at a high quality,
        # so the hairline ridges stay crisp. It's mostly black, so that still comes to about 4 KB.
        card = Image.open(png).convert("RGB").resize((W * 3 // 2, H * 3 // 2), Image.LANCZOS)
        card.save(out, quality=82, method=6)
        size = os.path.getsize(out)
        print("obsidian-card.webp", round(size / 1024, 1), "KB")
        if size > 10 * 1024:
            raise SystemExit("obsidian-card.webp is over 10 KB: lower the quality above")


if __name__ == "__main__":
    main()
