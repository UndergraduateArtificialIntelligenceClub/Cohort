"""Draws the Arcane theme's shop-card picture: public/skins/arcane-card.webp, 320 x 100 at twice that resolution, the
size pages/shop-looks.css shows it at. Keep it under 10 KB, so opening the shop stays light (see
make-card-previews.py).

It's one frame of the theme's own stone, rendered by the same shader the app uses (src/components/arcaneShaders.ts,
read straight from that file), zoomed out so a few veins fit across the card. It's drawn the way the stone looks
behind the page (flat arcane-blue veins on navy), held a little brighter so it reads at card size. Needs Google Chrome (or set CHROME to
a Chromium-based browser) and Pillow. Run it after changing the shader.

    python3 frontend/scripts/make-arcane-card.py
"""
import json
import os
import re
import subprocess
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "skins", "arcane-card.webp")
SHADERS = os.path.join(HERE, "..", "src", "components", "arcaneShaders.ts")
W, H = 320, 100
# How many CSS pixels of stone the card shows across (a big crack cell is about 300), and the moment to show
ZOOM = 2.2
T = 41.0

PAGE = """<!doctype html><style>html,body{margin:0}canvas{display:block;width:%(w)dpx;height:%(h)dpx}</style>
<canvas id="c" width="%(pw)d" height="%(ph)d"></canvas><script>
const S=%(shaders)s;
const cv=document.getElementById('c'),gl=cv.getContext('webgl',{antialias:false,preserveDrawingBuffer:true});
const p=gl.createProgram();
for(const [t,src] of [[gl.VERTEX_SHADER,S.VS],[gl.FRAGMENT_SHADER,S.FS]]){const s=gl.createShader(t);gl.shaderSource(s,src);
  gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw gl.getShaderInfoLog(s);gl.attachShader(p,s)}
gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);gl.useProgram(p);
const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
const u=n=>gl.getUniformLocation(p,n);gl.viewport(0,0,cv.width,cv.height);
gl.uniform2f(u('uRes'),cv.width,cv.height);gl.uniform2f(u('uCss'),%(cw)f,%(ch)f);gl.uniform1f(u('uT'),%(t)f);
// All of it drawn like the stone behind the page, a little brighter
gl.uniform2f(u('uCol'),-1e4,1e4);gl.uniform1f(u('uCeil'),0.09);gl.uniform1f(u('uHot'),0);
gl.uniform4fv(u('uS[0]'),new Float32Array(16));gl.drawArrays(gl.TRIANGLES,0,3);
</script>"""


def shaders():
    src = open(SHADERS).read()
    found = {name: body for name, _, body in re.findall(r"export const (\w+) =\s*([`\"])(.*?)\2;", src, re.S)}
    missing = {"VS", "FS"} - found.keys()
    if missing:
        raise SystemExit(f"Couldn't read {', '.join(sorted(missing))} from arcaneShaders.ts")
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


def main():
    with tempfile.TemporaryDirectory() as tmp:
        page = os.path.join(tmp, "arcane.html")
        png = os.path.join(tmp, "arcane.png")
        with open(page, "w") as f:
            f.write(PAGE % {"w": W, "h": H, "pw": W * 2, "ph": H * 2, "cw": W * ZOOM, "ch": H * ZOOM, "t": T,
                            "shaders": json.dumps(shaders())})
        subprocess.run(
            [chrome(), "--headless=new", "--hide-scrollbars", f"--user-data-dir={tmp}/profile", f"--window-size={W},{H}",
             "--force-device-scale-factor=2", "--virtual-time-budget=3000", f"--screenshot={png}", f"file://{page}"],
            check=True, capture_output=True,
        )
        Image.open(png).convert("RGB").save(OUT, quality=80, method=6)
    size = os.path.getsize(OUT)
    print("arcane-card.webp", round(size / 1024, 1), "KB")
    if size > 10 * 1024:
        raise SystemExit("arcane-card.webp is over 10 KB: lower the quality above")


if __name__ == "__main__":
    main()
