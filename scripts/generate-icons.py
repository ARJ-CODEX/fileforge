#!/usr/bin/env python3
"""Generate FileForge icons by A.R.J.

Design: three layered document sheets (glossy red, shiny gold, glossy black
front sheet with a forge flame) squeezed by two inward compression arrows —
transforming and compressing documents. Clean flat 2D, FORGE colors only,
no white or off-white, transparent outside the brand frame, glossy black
only inside it, artwork inside the maskable safe zone.
Requires Pillow. Run from anywhere: python3 scripts/generate-icons.py
"""
from PIL import Image, ImageDraw
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLACK = (11, 11, 15, 255)
PANEL = (23, 23, 31, 255)
GOLD = (212, 175, 55, 255)
GOLD_D = (140, 110, 32, 255)
RED = (217, 4, 41, 255)
RED_D = (110, 3, 24, 255)
S = 1024


def flame_points(cx, cy, w, h):
    pts = []
    for i in range(121):
        t = i / 120 * 2 * math.pi
        x = math.sin(t)
        y = -math.cos(t)
        taper = 0.35 + 0.65 * ((y + 1) / 2) ** 0.7
        pts.append((cx + x * w / 2 * taper, cy + y * h / 2))
    return pts


def sheet(d, x0, y0, x1, y1, fold, fill, outline, width):
    d.polygon([(x0, y0), (x1 - fold, y0), (x1, y0 + fold), (x1, y1), (x0, y1)],
              fill=fill, outline=outline, width=width)
    d.polygon([(x1 - fold, y0), (x1, y0 + fold), (x1 - fold, y0 + fold)], fill=RED)


def artwork(d, scale=1.0, cx=512, cy=512):
    def X(v):
        return cx + (v - 512) * scale

    def Y(v):
        return cy + (v - 512) * scale

    w = max(8, int(26 * scale))
    # Document layers cascading down-right: red, gold, then the front sheet.
    sheet(d, X(268), Y(196), X(620), Y(700), 92 * scale, RED_D, RED, w)
    sheet(d, X(330), Y(258), X(682), Y(762), 92 * scale, GOLD_D, GOLD, w)
    sheet(d, X(392), Y(320), X(744), Y(824), 92 * scale, PANEL, GOLD, w)
    # Forge flame on the front sheet.
    d.polygon(flame_points(X(568), Y(600), 210 * scale, 270 * scale), fill=RED)
    d.polygon(flame_points(X(568), Y(638), 118 * scale, 168 * scale), fill=GOLD)
    d.polygon(flame_points(X(568), Y(668), 56 * scale, 92 * scale), fill=BLACK)
    # Compression clamps: bold inward arrows squeezing the stack.
    arrow_w = max(6, int(14 * scale))
    d.polygon([(X(150), Y(452)), (X(268), Y(452)), (X(268), Y(402)),
               (X(372), Y(512)), (X(268), Y(622)), (X(268), Y(572)),
               (X(150), Y(572))], fill=RED, outline=GOLD, width=arrow_w)
    d.polygon([(X(874), Y(452)), (X(756), Y(452)), (X(756), Y(402)),
               (X(652), Y(512)), (X(756), Y(622)), (X(756), Y(572)),
               (X(874), Y(572))], fill=RED, outline=GOLD, width=arrow_w)


def icon(mode="framed"):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if mode == "framed":
        d.rounded_rectangle([56, 56, S - 56, S - 56], radius=200,
                            fill=BLACK, outline=GOLD, width=26)
        d.rounded_rectangle([96, 96, S - 96, S - 96], radius=168,
                            outline=RED, width=8)
        artwork(d, 0.90)
    elif mode == "maskable":
        d.rectangle([0, 0, S, S], fill=BLACK)
        artwork(d, 0.88)  # complete inside the maskable safe zone
    elif mode == "apple":
        d.rectangle([0, 0, S, S], fill=BLACK)
        d.rounded_rectangle([70, 70, S - 70, S - 70], radius=190,
                            outline=GOLD, width=22)
        artwork(d, 0.86)
    elif mode == "foreground":
        artwork(d, 0.70)  # adaptive-icon safe zone
    elif mode == "background":
        d.rectangle([0, 0, S, S], fill=BLACK)
        d.ellipse([-260, 640, 420, 1320], fill=(60, 4, 16, 255))
        d.ellipse([700, -320, 1330, 310], fill=(58, 46, 10, 255))
    return img


def save(img, path, size):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(ROOT, path))
    print(path, size)


def main():
    framed = icon("framed")
    mask = icon("maskable")
    apple = icon("apple")
    for size, name in [(512, "icon-512.png"), (192, "icon-192.png"),
                       (180, "icon-180.png"), (144, "icon-144.png"),
                       (96, "icon-96.png"), (72, "icon-72.png"),
                       (48, "icon-48.png")]:
        save(framed, name, size)
    save(mask, "icon-maskable-512.png", 512)
    save(apple, "apple-touch-icon.png", 180)
    save(icon("foreground"), "mobile/resources/icon-foreground.png", 1024)
    save(icon("background"), "mobile/resources/icon-background.png", 1024)
    save(framed, "mobile/resources/icon.png", 1024)
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64),
                 (128, 128), (256, 256)]
    framed.save(os.path.join(ROOT, "favicon.ico"), sizes=ico_sizes)
    framed.save(os.path.join(ROOT, "desktop/icon.ico"), sizes=ico_sizes)
    # Android launcher densities (legacy + adaptive foreground).
    densities = {"mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216),
                 "xxhdpi": (144, 324), "xxxhdpi": (192, 432)}
    foreground = icon("foreground")
    for name, (icon_size, fore_size) in densities.items():
        folder = os.path.join(ROOT, "mobile/resources", f"mipmap-{name}")
        os.makedirs(folder, exist_ok=True)
        framed.resize((icon_size, icon_size), Image.LANCZOS).save(
            os.path.join(folder, "ic_launcher.png"))
        framed.resize((icon_size, icon_size), Image.LANCZOS).save(
            os.path.join(folder, "ic_launcher_round.png"))
        foreground.resize((fore_size, fore_size), Image.LANCZOS).save(
            os.path.join(folder, "ic_launcher_foreground.png"))
    # Framing proof: launcher masks + small sizes on a dark checkerboard.
    proof = Image.new("RGBA", (1280, 860), (28, 28, 34, 255))
    pd = ImageDraw.Draw(proof)
    for y in range(0, 860, 40):
        for x in range(0, 1280, 40):
            if (x // 40 + y // 40) % 2 == 0:
                pd.rectangle([x, y, x + 40, y + 40], fill=(38, 38, 46, 255))

    def masked(src, size, shape):
        im = src.resize((size, size), Image.LANCZOS)
        m = Image.new("L", (size, size), 0)
        md = ImageDraw.Draw(m)
        if shape == "circle":
            md.ellipse([0, 0, size, size], fill=255)
        elif shape == "squircle":
            md.rounded_rectangle([0, 0, size, size],
                                 radius=int(size * 0.38), fill=255)
        else:
            md.rounded_rectangle([0, 0, size, size],
                                 radius=int(size * 0.22), fill=255)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), m)
        return out

    x = 60
    for shape in ["circle", "squircle", "rounded"]:
        proof.alpha_composite(masked(mask, 300, shape), (x, 60))
        x += 360
    x = 60
    for size in [96, 64, 48, 32]:
        proof.alpha_composite(framed.resize((size, size), Image.LANCZOS), (x, 470))
        x += 170
    proof.alpha_composite(masked(mask, 300, "circle"), (880, 450))
    proof.convert("RGB").save(os.path.join(ROOT, "docs/icon-framing-proof.png"))
    print("framing proof done")


if __name__ == "__main__":
    main()
