"""Generate the Starisle app icon (PNG + multi-resolution Windows ICO)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
BUILD.mkdir(exist_ok=True)
S = 4
SIZE = 1024


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (round((a[3] + (b[3] - a[3]) * t) if len(a) > 3 else 255),)


def gradient(size, c1, c2, diagonal=True):
    small = 192
    img = Image.new("RGBA", (small, small))
    px = img.load()
    for y in range(small):
        for x in range(small):
            t = ((x + y) / (2 * (small - 1))) if diagonal else (y / (small - 1))
            px[x, y] = lerp(c1, c2, t)
    return img.resize((size, size), Image.Resampling.BICUBIC)


def rounded_mask(size, box, radius):
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(box, radius=radius, fill=255)
    return mask


W = SIZE * S
canvas = Image.new("RGBA", (W, W), (0, 0, 0, 0))

# Outer soft shadow + rounded gradient tile
shadow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle((54 * S, 74 * S, 970 * S, 990 * S), radius=232 * S, fill=(1, 10, 20, 130))
shadow = shadow.filter(ImageFilter.GaussianBlur(28 * S))
canvas.alpha_composite(shadow)

mask = rounded_mask(W, (42 * S, 42 * S, 982 * S, 982 * S), 236 * S)
grad = gradient(W, (97, 242, 224, 255), (78, 119, 255, 255))
canvas.paste(grad, (0, 0), mask)

# Glossy top-left highlight
gloss = Image.new("RGBA", (W, W), (0, 0, 0, 0))
gd = ImageDraw.Draw(gloss)
gd.ellipse((-150 * S, -240 * S, 760 * S, 450 * S), fill=(255, 255, 255, 88))
gloss = gloss.filter(ImageFilter.GaussianBlur(55 * S))
gloss.putalpha(Image.composite(gloss.getchannel("A"), Image.new("L", (W, W), 0), mask))
canvas.alpha_composite(gloss)

# Four-point island star
star_layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
star = ImageDraw.Draw(star_layer)


def star_points(cx, cy, outer, inner, ratio=0.24, points=4, rotation=-90):
    pts = []
    import math
    for i in range(points * 2):
        r = outer if i % 2 == 0 else inner
        angle = math.radians(rotation + i * 180 / points)
        pts.append((cx + math.cos(angle) * r, cy + math.sin(angle) * r))
    return pts


# A slightly asymmetric, soft four-point star
star.polygon(star_points(512 * S, 508 * S, 390 * S, 120 * S, rotation=-90), fill=(250, 255, 255, 255))
star_layer = star_layer.filter(ImageFilter.GaussianBlur(1.3 * S))
canvas.alpha_composite(star_layer)

# Crescent cut inside the star
cut = Image.new("RGBA", (W, W), (0, 0, 0, 0))
cd = ImageDraw.Draw(cut)
cd.ellipse((570 * S, 300 * S, 764 * S, 494 * S), fill=(11, 43, 63, 224))
canvas.alpha_composite(cut)

# Small secondary star
mini = Image.new("RGBA", (W, W), (0, 0, 0, 0))
md = ImageDraw.Draw(mini)
md.polygon(star_points(322 * S, 720 * S, 56 * S, 19 * S, rotation=-90), fill=(249, 255, 255, 228))
canvas.alpha_composite(mini)

# Inner border highlight
edge = Image.new("RGBA", (W, W), (0, 0, 0, 0))
ed = ImageDraw.Draw(edge)
ed.rounded_rectangle((48 * S, 48 * S, 976 * S, 976 * S), radius=231 * S, outline=(255, 255, 255, 72), width=4 * S)
canvas.alpha_composite(edge)

icon = canvas.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
icon.save(BUILD / "icon.png")
icon.resize((512, 512), Image.Resampling.LANCZOS).save(BUILD / "icon-512.png")
icon.save(BUILD / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("Generated", BUILD / "icon.png", "and", BUILD / "icon.ico")
