# App icon: dark rounded tile with four amber equalizer bars (same motif and colours as the tray icon and the UI).
# Writes build/icon.png (1024) and build/icon.ico (16-256), which electron-builder picks up for the exe and installer.
#   python scripts/make-icon.py      (needs Pillow)
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "build")
S = 4096   # drawn large, scaled down for smooth edges

BG_TOP, BG_BOT = (38, 36, 44), (22, 21, 26)        # tile: #26242c -> #16151a
BAR_TOP, BAR_BOT = (255, 196, 92), (245, 140, 35)  # bars: warm amber gradient around #f5a623
HEIGHTS = [0.40, 0.72, 0.56, 0.30]                 # of the tile's inner height

def vgrad(w, h, top, bot):
    g = Image.new("RGB", (1, h))
    for y in range(h):
        t = y / max(h - 1, 1)
        g.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bot)))
    return g.resize((w, h))

def draw():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    pad, r = round(S * 0.06), round(S * 0.22)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, S - pad, S - pad], r, fill=255)
    img.paste(vgrad(S, S, BG_TOP, BG_BOT), (0, 0), mask)

    n, bw, gap = len(HEIGHTS), round(S * 0.12), round(S * 0.06)
    x0 = (S - (n * bw + (n - 1) * gap)) // 2
    base, top = round(S * 0.76), round(S * 0.24)
    bars = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(bars)
    for i, h in enumerate(HEIGHTS):
        x = x0 + i * (bw + gap)
        d.rounded_rectangle([x, base - round((base - top) * h / max(HEIGHTS)), x + bw, base], bw // 2, fill=255)
    img.paste(vgrad(S, base - top, BAR_TOP, BAR_BOT), (0, top), bars.crop((0, top, S, base)))
    return img

big = draw()
os.makedirs(OUT, exist_ok=True)
big.resize((1024, 1024), Image.LANCZOS).save(os.path.join(OUT, "icon.png"))
sizes = [16, 24, 32, 48, 64, 128, 256]
big.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "icon.ico"), sizes=[(s, s) for s in sizes])
print("wrote build/icon.png, build/icon.ico")
