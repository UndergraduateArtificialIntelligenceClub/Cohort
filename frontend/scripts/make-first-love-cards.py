"""Draws the shop-card pictures for the First Love theme: public/skins/firstlove-card.webp (golden hour, light mode)
and firstlove-dusk-card.webp (dusk, dark mode), 320 x 100 at twice that resolution, the size pages/shop-looks.css
shows them at (the card blends one into the other). Keep each under 10 KB, so opening the shop stays light (see
make-card-previews.py).

Each is one frame of the theme's own water, rendered by the same shaders the app uses
(src/components/firstLoveShaders.ts, read straight from that file) without the mist the app puts under text. Needs
Google Chrome (or set CHROME to a Chromium-based browser) and Pillow. Run it after changing the shaders.

    python3 frontend/scripts/make-first-love-cards.py
"""
import json
import os
import re
import subprocess
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKINS = os.path.join(HERE, "..", "public", "skins")
SHADERS = os.path.join(HERE, "..", "src", "components", "firstLoveShaders.ts")
W, H = 320, 100

# name: uD (0 golden hour, 1 after sunset) and the moment of the water to show
CARDS = {"firstlove": (0, 12.0), "firstlove-dusk": (1, 12.0)}

# A one-frame copy of FirstLoveSky.tsx's passes, without the motes, the mist or the resizing
PAGE = """<!doctype html><style>html,body{margin:0;background:#000}canvas{display:block;width:%(w)dpx;height:%(h)dpx}</style>
<canvas id="c" width="%(pw)d" height="%(ph)d"></canvas><script>
const S=%(shaders)s,D=%(d)s,T=%(t)s;
const cv=document.getElementById('c'),gl=cv.getContext('webgl',{antialias:false,preserveDrawingBuffer:true});
function prog(fs){const p=gl.createProgram();for(const [t,src] of [[gl.VERTEX_SHADER,S.VS],[gl.FRAGMENT_SHADER,S.HEAD+fs]]){
  const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw gl.getShaderInfoLog(s);gl.attachShader(p,s)}
  gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);return p}
function tgt(w,h){const tx=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tx);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);
  for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
  const fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tx,0);return {tx,fb,w,h}}
const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
const P={scene:prog(S.SCENE),down:prog(S.DOWN),bokeh:prog(S.BOKEH),blur:prog(S.BLUR),final:prog(S.FINAL)};
const w=cv.width,h=cv.height,q=[Math.ceil(w/4),Math.ceil(h/4)],e=[Math.ceil(w/8),Math.ceil(h/8)];
const R={S:tgt(w,h),Q:tgt(...q),B:tgt(...q),B2:tgt(...q),E1:tgt(...e),E2:tgt(...e)};
function pass(p,out,tex,set){gl.useProgram(p);gl.bindFramebuffer(gl.FRAMEBUFFER,out?out.fb:null);gl.viewport(0,0,out?out.w:w,out?out.h:h);
  tex.forEach(([n,r],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,r.tx);gl.uniform1i(gl.getUniformLocation(p,n),i)});
  const u=n=>gl.getUniformLocation(p,n);set(u);gl.drawArrays(gl.TRIANGLES,0,3)}
pass(P.scene,R.S,[],u=>{gl.uniform2f(u('uRes'),w,h);gl.uniform1f(u('uT'),T);gl.uniform1f(u('uD'),D)});
pass(P.down,R.Q,[['uTex',R.S]],u=>gl.uniform2f(u('uPx'),1/w,1/h));
pass(P.bokeh,R.B,[['uTex',R.Q]],u=>{gl.uniform1f(u('uR'),.05);gl.uniform1f(u('uAsp'),w/h)});
pass(P.blur,R.B2,[['uTex',R.B]],u=>gl.uniform2f(u('uDir'),.8/R.B.w,0));
pass(P.blur,R.B,[['uTex',R.B2]],u=>gl.uniform2f(u('uDir'),0,.8/R.B.h));
pass(P.down,R.E1,[['uTex',R.Q]],u=>gl.uniform2f(u('uPx'),1/R.Q.w,1/R.Q.h));
pass(P.blur,R.E2,[['uTex',R.E1]],u=>gl.uniform2f(u('uDir'),1.6/R.E1.w,0));
pass(P.blur,R.E1,[['uTex',R.E2]],u=>gl.uniform2f(u('uDir'),0,1.6/R.E1.h));
pass(P.final,null,[['uS',R.S],['uB',R.B],['uG',R.E1]],u=>{gl.uniform2f(u('uRes'),w,h);gl.uniform2f(u('uCss'),%(w)d,%(h)d);
  gl.uniform1f(u('uT'),T);gl.uniform1f(u('uD'),D);gl.uniform1f(u('uDark'),D);gl.uniform1f(u('uMist'),0);gl.uniform4fv(u('uM[0]'),new Float32Array(40))});
</script>"""


def shaders():
    src = open(SHADERS).read()
    found = {name: body for name, _, body in re.findall(r"export const (\w+) =\s*([`\"])(.*?)\2;", src, re.S)}
    missing = {"VS", "HEAD", "SCENE", "DOWN", "BOKEH", "BLUR", "FINAL"} - found.keys()
    if missing:
        raise SystemExit(f"Couldn't read {', '.join(sorted(missing))} from firstLoveShaders.ts")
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
    code = json.dumps(shaders())
    with tempfile.TemporaryDirectory() as tmp:
        for name, (d, t) in CARDS.items():
            page = os.path.join(tmp, f"{name}.html")
            png = os.path.join(tmp, f"{name}.png")
            with open(page, "w") as f:
                f.write(PAGE % {"w": W, "h": H, "pw": W * 2, "ph": H * 2, "shaders": code, "d": d, "t": t})
            subprocess.run(
                [chrome(), "--headless=new", "--hide-scrollbars", f"--user-data-dir={tmp}/profile", f"--window-size={W},{H}",
                 "--force-device-scale-factor=2", "--virtual-time-budget=3000", f"--screenshot={png}", f"file://{page}"],
                check=True, capture_output=True,
            )
            out = os.path.join(SKINS, f"{name}-card.webp")
            Image.open(png).convert("RGB").save(out, quality=70, method=6)
            size = os.path.getsize(out)
            print(f"{name}-card.webp", round(size / 1024, 1), "KB")
            if size > 10 * 1024:
                raise SystemExit(f"{name}-card.webp is over 10 KB: lower the quality above")


if __name__ == "__main__":
    main()
