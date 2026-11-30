"""Export platform icons from the GraphMind AI app icon master. Requires Pillow."""

from pathlib import Path

from PIL import Image


root = Path(__file__).resolve().parents[1]
source = root / "assets" / "app-icon.png"

with Image.open(source) as original:
    icon = original.convert("RGBA")

if icon.width != icon.height:
    raise ValueError("The icon master must be square.")

for filename, size, opaque in (
    ("favicon.png", 64, False),
    ("apple-touch-icon.png", 180, True),
    ("icon-512.png", 512, False),
    ("icon-maskable-512.png", 512, True),
):
    output = icon.resize((size, size), Image.Resampling.LANCZOS)
    if opaque:
        canvas = Image.new("RGBA", output.size, "#0b1032")
        output = Image.alpha_composite(canvas, output).convert("RGB")
    output.save(root / "public" / filename, optimize=True)

icon.save(
    root / "desktop" / "app.ico",
    sizes=[(size, size) for size in (16, 20, 24, 32, 40, 48, 64, 128, 256)],
    bitmap_format="bmp",
)
