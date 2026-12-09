"""Regenerates the AetherOS icon set in apps/desktop/assets (requires Pillow).

Flat mark per AGENTS.md palette: Obsidian rounded tile, three Precision Cobalt mesh nodes joined by
Titanium links. Run: python3 apps/desktop/scripts/make-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

OBSIDIAN = (11, 15, 20, 255)
BORDER = (30, 37, 48, 255)
COBALT = (59, 130, 246, 255)
TITANIUM = (226, 232, 240, 255)
OUT = Path(__file__).resolve().parent.parent / "assets"


def mark(size: int, tile: bool = True) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if tile:
        r = int(s * 0.22)
        d.rounded_rectangle((0, 0, s - 1, s - 1), radius=r, fill=OBSIDIAN, outline=BORDER, width=max(scale, s // 64))
    pad = s * (0.24 if tile else 0.12)
    top = (s / 2, pad)
    left = (pad, s - pad)
    right = (s - pad, s - pad)
    link = max(scale, int(s * (0.05 if tile else 0.08)))
    for a, b in ((top, left), (top, right), (left, right)):
        d.line((a, b), fill=TITANIUM, width=link)
    node = s * (0.1 if tile else 0.15)
    for cx, cy in (top, left, right):
        d.ellipse((cx - node, cy - node, cx + node, cy + node), fill=COBALT)
    return img.resize((size, size), Image.LANCZOS)


OUT.mkdir(exist_ok=True)
mark(512).save(OUT / "icon.png")
mark(256).save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
mark(32, tile=False).save(OUT / "tray.png")
mark(64, tile=False).save(OUT / "tray@2x.png")
mark(256, tile=False).save(OUT / "tray.ico", sizes=[(16, 16), (24, 24), (32, 32)])
print("icons written to", OUT)
