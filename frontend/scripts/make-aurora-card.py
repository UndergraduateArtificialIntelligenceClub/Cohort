"""Draws the Aurora theme's shop card: public/skins/aurora-card.webp, 320 x 100 at twice that resolution, the size
pages/shop-looks.css shows it at. Keep it under 10 KB, so opening the shop stays light (see make-card-previews.py).

It's one frame of the theme's own sky, rendered by the same shader the app uses (src/components/auroraShaders.ts,
read straight from that file) at full strength, as it shows beside the page on a wide screen, rather than held dark
as it is under text. The sky is laid out as if on a 640 x 200 screen and drawn at half size, so the lights, the
mountain and the lake all fit. Needs Google
Chrome (or set CHROME to a Chromium-based browser) and Pillow. Run it after changing the shader.

    python3 frontend/scripts/make-aurora-card.py
"""
import json
import os
import re
import subprocess
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKINS = os.path.join(HERE, "..", "public", "skins")
SHADERS = os.path.join(HERE, "..", "src", "components", "auroraShaders.ts")
W, H = 320, 100
# The moment of the sky to show
T = 40.0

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
gl.uniform2f(u('uRes'),cv.width,cv.height);gl.uniform2f(u('uCss'),%(cw)d,%(ch)d);gl.uniform1f(u('uT'),%(t)s);
gl.uniform1f(u('uF'),0);gl.uniform2f(u('uCol'),1e5,-1e5);gl.uniform1f(u('uCeil'),.066);gl.uniform1f(u('uHot'),1);
gl.uniform4fv(u('uR[0]'),new Float32Array(16));gl.drawArrays(gl.TRIANGLES,0,3);
</script>"""


def shaders():
    src = open(SHADERS).read()
    found = {name: body for name, _, body in re.findall(r"export const (\w+) =\s*([`\"])(.*?)\2;", src, re.S)}
    if {"VS", "FS"} - found.keys():
        raise SystemExit("Couldn't read VS and FS from auroraShaders.ts")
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


def render(out_png, w, h, layout, t=T):
    """One frame, w x h CSS pixels at 2x, laid out as if the screen were layout (width, height)."""
    with tempfile.TemporaryDirectory() as tmp:
        page = os.path.join(tmp, "aurora.html")
        with open(page, "w") as f:
            f.write(PAGE % {"w": w, "h": h, "pw": w * 2, "ph": h * 2, "cw": layout[0], "ch": layout[1],
                            "shaders": json.dumps(shaders()), "t": t})
        subprocess.run(
            [chrome(), "--headless=new", "--hide-scrollbars", f"--user-data-dir={tmp}/profile", f"--window-size={w},{h}",
             "--force-device-scale-factor=2", "--virtual-time-budget=3000", f"--screenshot={out_png}", f"file://{page}"],
            check=True, capture_output=True,
        )


def main():
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "card.png")
        render(png, W, H, (640, 200))
        out = os.path.join(SKINS, "aurora-card.webp")
        Image.open(png).convert("RGB").save(out, quality=66, method=6)
        size = os.path.getsize(out)
        print("aurora-card.webp", round(size / 1024, 1), "KB")
        if size > 10 * 1024:
            raise SystemExit("aurora-card.webp is over 10 KB: lower the quality above")


if __name__ == "__main__":
    main()
