#!/usr/bin/env python3
"""
Generate PWA icons for Bluetens Control.

Produces a simple monochrome lightning-bolt glyph (matching the in-app
favicon convention) on a dark rounded-square background. Run once to
regenerate the PNGs if the design changes:

    python3 icons/generate.py

Outputs:
    icons/icon-192.png       (manifest icon, purpose: any)
    icons/icon-512.png       (manifest icon, purpose: any)
    icons/icon-512-maskable.png (manifest icon, purpose: maskable -- extra safe-zone padding)
    icons/apple-touch-icon.png (180x180 for iOS)
"""

from PIL import Image, ImageDraw

# Vuetify dark theme surface-ish blue/teal; plays well with the dark UI.
BG = (25, 30, 40, 255)      # dark navy
FG = (255, 213, 79, 255)    # amber lightning (good contrast on dark bg)

def lightning_path(cx, cy, h):
    """Return a polygon approximating a classic lightning bolt, centered on (cx, cy) with height h."""
    # Proportions tuned visually -- not a standard symbol
    w = h * 0.55
    return [
        (cx - w * 0.20, cy - h * 0.50),   # top
        (cx + w * 0.35, cy - h * 0.50),
        (cx + w * 0.05, cy - h * 0.05),
        (cx + w * 0.40, cy - h * 0.05),
        (cx - w * 0.30, cy + h * 0.50),
        (cx - w * 0.05, cy + h * 0.08),
        (cx - w * 0.40, cy + h * 0.08),
    ]

def render(size, maskable=False):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Background: rounded square. Maskable variant keeps content inside 80% safe zone.
    radius = int(size * 0.22)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=BG)

    # Glyph sizing: smaller for maskable (so it survives Android's circle/squircle mask)
    glyph_h = size * (0.48 if maskable else 0.62)
    draw.polygon(lightning_path(size / 2, size / 2, glyph_h), fill=FG)

    return img

def main():
    targets = [
        ("icons/icon-192.png", 192, False),
        ("icons/icon-512.png", 512, False),
        ("icons/icon-512-maskable.png", 512, True),
        ("icons/apple-touch-icon.png", 180, False),
    ]
    for path, size, maskable in targets:
        img = render(size, maskable)
        img.save(path, "PNG", optimize=True)
        print(f"wrote {path} ({size}x{size}{' maskable' if maskable else ''})")

if __name__ == "__main__":
    main()
