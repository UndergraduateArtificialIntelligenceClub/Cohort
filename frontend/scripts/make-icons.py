"""Draw Cohort's overlap mark as home screen icons: light squares on the dark page color, like favicon.svg in dark mode.
Same geometry as Logo in Icons.tsx (viewBox 32: squares at 3,3 and 12,12, side 17, radius 4)."""
import sys
from PIL import Image, ImageChops, ImageDraw

BG, INK, GREEN = (0x13, 0x13, 0x13), (0xED, 0xEC, 0xE8), (0x63, 0xB8, 0x92)
SS = 4  # supersample, then shrink, for smooth edges


def mark(size: int, span: float) -> Image.Image:
    """span = share of the icon's width the two squares cover (they cover 26 of 32 units)."""
    big = size * SS
    unit = big * span / 26
    off = (big - 26 * unit) / 2 - 3 * unit  # centers units 3..29

    def square(x: float) -> list[float]:
        return [off + x * unit, off + x * unit, off + (x + 17) * unit, off + (x + 17) * unit]

    def mask(x: float) -> Image.Image:
        m = Image.new("L", (big, big), 0)
        ImageDraw.Draw(m).rounded_rectangle(square(x), radius=4 * unit, fill=255)
        return m

    a, b = mask(3), mask(12)
    img = Image.new("RGB", (big, big), BG)
    img.paste(INK, mask=ImageChops.lighter(a, b))
    img.paste(GREEN, mask=ImageChops.multiply(a, b))
    return img.resize((size, size), Image.LANCZOS)


out = sys.argv[1]
# "any" icons keep the current proportions (about 62% wide); iOS and Android round the corners themselves
for name, size in [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)]:
    mark(size, 0.62).save(f"{out}/{name}", optimize=True)
# Maskable icons get cropped to a circle or squircle: keep the mark inside the middle 80% circle
for name, size in [("icon-maskable-192.png", 192), ("icon-maskable-512.png", 512)]:
    mark(size, 0.5).save(f"{out}/{name}", optimize=True)
