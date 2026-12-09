"""Draws the small shop-card pictures for themes whose art is SVG: public/skins/<name>-card.webp, 320 x 100 at twice
that resolution, the size pages/shop-looks.css shows them at (it covers the card at every width). The shop shows
these instead of the full art, so opening it stays light however many themes it sells: keep each under 10 KB.

Each is a screenshot of the theme's own art, laid out the way its card used to lay out the full files, so the card
looks the same. Needs Google Chrome (or set CHROME to a Chromium-based browser) and Pillow. Run it after redrawing a
theme's art (make-floral.py, make-stardust.py). Themes drawn with Python make their card picture themselves
(make-chrome.py).

    python3 frontend/scripts/make-card-previews.py
"""
import os
import subprocess
import tempfile

from PIL import Image

SKINS = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "skins"))
W, H = 320, 100

# name: the art layers under the card's own gradients (pages/shop-looks.css), and the page color they sit on
CARDS = {
    "floral": ('url("floral-light.svg") -40px -60px / 260px 260px', "#f3f5f7"),
    "stardust": ('url("stardust-spark-a.svg") 0 0 / 300px 300px, url("stardust-frost.svg") 0 0 / 160px 160px', "#05060c"),
}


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
        for name, (layers, base) in CARDS.items():
            # The page sits next to the art so its relative urls resolve
            page = os.path.join(SKINS, f".card-{name}.html")
            png = os.path.join(tmp, f"{name}.png")
            with open(page, "w") as f:
                f.write(f"<!doctype html><style>body {{ margin: 0; background: {layers}, {base}; }}</style><body></body>")
            try:
                subprocess.run(
                    [chrome(), "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={tmp}/profile",
                     f"--window-size={W},{H}", "--force-device-scale-factor=2", "--virtual-time-budget=5000", f"--screenshot={png}", f"file://{page}"],
                    check=True, capture_output=True,
                )
            finally:
                os.remove(page)
            out = os.path.join(SKINS, f"{name}-card.webp")
            Image.open(png).convert("RGB").save(out, quality=72, method=6)
            print(f"{name}-card.webp", os.path.getsize(out) // 1024, "KB")


if __name__ == "__main__":
    main()
