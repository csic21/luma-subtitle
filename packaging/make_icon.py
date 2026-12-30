#!/usr/bin/env python3
"""Build packaging/AppIcon.icns from the original Luma Subtitle icon (packaging/icons/icon.png)."""
import io
import os
import struct
from PIL import Image

SIZES = {
    b"ic07": 128,
    b"ic08": 256,
    b"ic09": 512,
    b"ic10": 1024,
    b"ic11": 32,
    b"ic12": 64,
    b"ic13": 256,
    b"ic14": 512,
}

SRC_ICON = os.path.join("packaging", "icons", "icon.png")
OUT_ICNS = os.path.join("packaging", "AppIcon.icns")


def main() -> None:
    src = Image.open(SRC_ICON).convert("RGBA")
    chunks = []
    cache = {}
    for tag, px in SIZES.items():
        if px not in cache:
            resized = src if src.size == (px, px) else src.resize((px, px), Image.LANCZOS)
            buf = io.BytesIO()
            resized.save(buf, format="PNG")
            cache[px] = buf.getvalue()
        data = cache[px]
        chunks.append(tag + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    with open(OUT_ICNS, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)
    print(f"Wrote {OUT_ICNS} ({os.path.getsize(OUT_ICNS)} bytes) from {SRC_ICON}")


if __name__ == "__main__":
    main()
