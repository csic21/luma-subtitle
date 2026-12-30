#!/usr/bin/env python3
"""Generate packaging/AppIcon.icns for Luma Subtitle (macOS app icon).

Draws a minimal rounded-square icon: deep indigo gradient background with a
white subtitle card and three caption lines. Renders each required size with
Pillow and packs PNG payloads into an .icns container. Run from repo root:
    python3 packaging/make_icon.py
"""
import io
import struct
from PIL import Image, ImageDraw

SIZES = {
    b"icp4": 16, b"icp5": 32, b"icp6": 64,
    b"ic07": 128, b"ic08": 256, b"ic09": 512, b"ic10": 1024,
    b"ic11": 32, b"ic12": 64, b"ic13": 256, b"ic14": 512,
}


def render(px: int) -> Image.Image:
    s = 4  # supersample
    n = px * s
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    grad = Image.new("RGBA", (n, n))
    gd = ImageDraw.Draw(grad)
    top, bot = (58, 78, 196), (24, 30, 92)
    for y in range(n):
        t = y / max(n - 1, 1)
        gd.line([(0, y), (n, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bot)) + (255,))
    mask = Image.new("L", (n, n), 0)
    inset = int(n * 0.06)
    ImageDraw.Draw(mask).rounded_rectangle([inset, inset, n - inset, n - inset], radius=int(n * 0.2), fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    # subtitle card
    cx0, cy0, cx1, cy1 = n * 0.18, n * 0.34, n * 0.82, n * 0.70
    d.rounded_rectangle([cx0, cy0, cx1, cy1], radius=n * 0.05, fill=(255, 255, 255, 240))
    # caption lines
    lw = n * 0.045
    d.rounded_rectangle([n * 0.26, n * 0.43, n * 0.74, n * 0.43 + lw], radius=lw / 2, fill=(40, 52, 140, 255))
    d.rounded_rectangle([n * 0.32, n * 0.54, n * 0.68, n * 0.54 + lw], radius=lw / 2, fill=(96, 170, 230, 255))
    return img.resize((px, px), Image.LANCZOS)


def main() -> None:
    chunks = []
    cache = {}
    for tag, px in SIZES.items():
        if px not in cache:
            buf = io.BytesIO()
            render(px).save(buf, format="PNG")
            cache[px] = buf.getvalue()
        data = cache[px]
        chunks.append(tag + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    with open("packaging/AppIcon.icns", "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


if __name__ == "__main__":
    main()
