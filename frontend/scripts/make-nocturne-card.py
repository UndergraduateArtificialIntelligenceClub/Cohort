"""Draws the Nocturne theme's shop card: public/skins/nocturne-card.webp, 320 x 100 at one and a half times that
resolution, the size pages/shop-looks.css shows it at. Keep it under 10 KB, so opening the shop stays light (see
make-card-previews.py).

It's one frame of the theme's own night, rendered by the same shader the app uses
(src/components/nocturneShaders.ts, read straight from that file), at the brightness it shows beside the page. A
card is a wide strip, and the scene on a screen that shape would be tiny, so it's drawn 320 x 250 and the card is the
band across it that holds the moon and the tops of the towers around it. Needs Google Chrome (or set CHROME to a
Chromium-based browser) and Pillow. Run it after changing the shader.

    python3 frontend/scripts/make-nocturne-card.py
"""
import json
import os
import re
import subprocess
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKINS = os.path.join(HERE, "..", "public", "skins")
SHADERS = os.path.join(HERE, "..", "src", "components", "nocturneShaders.ts")
W, H = 320, 100
# The frame the card is cut from, and how far down it the card's top edge is
FRAME_H = 250
TOP = 52
# Where the camera stands (uTilt): at rest
TILT = (0.0, 0.0)
# How bright: as it shows beside the page
HOT = 1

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
gl.uniform2f(u('uCol'),1e5,-1e5);gl.uniform1f(u('uCeil'),.08);gl.uniform1f(u('uHot'),%(hot)s);
gl.uniform2f(u('uTilt'),%(tx)s,%(ty)s);gl.uniform1f(u('uDrift'),0);gl.uniform1f(u('uClear'),0);gl.uniform1f(u('uSamples'),4);
gl.uniform4fv(u('uS[0]'),new Float32Array(16));gl.drawArrays(gl.TRIANGLES,0,3);
</script>"""


def shaders():
    src = open(SHADERS).read()
    found = {name: body for name, _, body in re.findall(r"export const (\w+) =\s*([`\"])(.*?)\2;", src, re.S)}
    if {"VS", "FS"} - found.keys():
        raise SystemExit("Couldn't read VS and FS from nocturneShaders.ts")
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
        page = os.path.join(tmp, "nocturne.html")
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
        render(png, W, FRAME_H, (W, FRAME_H))
        out = os.path.join(SKINS, "nocturne-card.webp")
        # Saved at one and a half times the card's size rather than twice, which is sharp enough, and at a high quality,
        # so the roof lines and the small windows stay crisp.
        frame = Image.open(png).convert("RGB")
        card = frame.crop((0, TOP * 2, W * 2, (TOP + H) * 2)).resize((W * 3 // 2, H * 3 // 2), Image.LANCZOS)
        card.save(out, quality=82, method=6)
        size = os.path.getsize(out)
        print("nocturne-card.webp", round(size / 1024, 1), "KB")
        if size > 10 * 1024:
            raise SystemExit("nocturne-card.webp is over 10 KB: lower the quality above")


if __name__ == "__main__":
    main()
