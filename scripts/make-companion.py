"""Cut the supplied 大肥鱼 character art out of its white background.

Usage: python scripts/make-companion.py <source.jpg> [output.png]
The cutout is used for the home-page companion button and the chat panel.
"""
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image


def main() -> None:
    source = Path(sys.argv[1] if len(sys.argv) > 1 else "shots/dafeiyu-source.jpg")
    target = Path(sys.argv[2] if len(sys.argv) > 2 else "src/assets/dafeiyu.png")
    preview = Path("docs/screenshots/dafeiyu-cutout-preview.png")
    image = Image.open(source).convert("RGB")
    data = np.array(image).astype(np.int16)
    h, w, _ = data.shape
    lo = data.min(axis=2)
    hi = data.max(axis=2)
    # Flood fill only the white area connected to the image border. This keeps
    # the white lace and apron inside the character intact behind its outlines.
    candidate = (lo >= 222) & ((hi - lo) <= 28)
    background = np.zeros((h, w), dtype=bool)
    queue = deque()
    for x in range(w):
        for y in (0, h - 1):
            if candidate[y, x] and not background[y, x]:
                background[y, x] = True
                queue.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if candidate[y, x] and not background[y, x]:
                background[y, x] = True
                queue.append((y, x))
    while queue:
        y, x = queue.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and candidate[ny, nx] and not background[ny, nx]:
                background[ny, nx] = True
                queue.append((ny, nx))
    # Feather just the one-pixel anti-aliased fringe next to the background.
    grown = background.copy()
    grown[1:, :] |= background[:-1, :]
    grown[:-1, :] |= background[1:, :]
    grown[:, 1:] |= background[:, :-1]
    grown[:, :-1] |= background[:, 1:]
    fringe = grown & ~background
    alpha = np.where(background, 0, 255).astype(np.uint8)
    alpha[fringe] = np.clip((255 - lo[fringe]) * 8, 0, 255).astype(np.uint8)
    rgba = np.dstack([data.astype(np.uint8), alpha])
    cutout = Image.fromarray(rgba, "RGBA")
    ys, xs = np.where(alpha > 8)
    if len(xs):
        pad = 10
        box = (max(0, int(xs.min()) - pad), max(0, int(ys.min()) - pad), min(w, int(xs.max()) + pad + 1), min(h, int(ys.max()) + pad + 1))
        cutout = cutout.crop(box)
    target.parent.mkdir(parents=True, exist_ok=True)
    cutout.save(target, optimize=True)
    # A pink-backed preview makes white-background leakage easy to spot.
    preview.parent.mkdir(parents=True, exist_ok=True)
    canvas_size = 560
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (255, 214, 228, 255))
    from PIL import ImageDraw
    draw = ImageDraw.Draw(canvas)
    for y in range(0, canvas_size, 28):
        for x in range(0, canvas_size, 28):
            if (x // 28 + y // 28) % 2 == 0:
                draw.rectangle((x, y, x + 27, y + 27), fill=(255, 226, 237, 255))
    fitted = cutout.copy()
    fitted.thumbnail((canvas_size - 40, canvas_size - 40), Image.Resampling.LANCZOS)
    canvas.alpha_composite(fitted, ((canvas_size - fitted.width) // 2, (canvas_size - fitted.height) // 2))
    canvas.convert("RGB").save(preview)
    print(f"cutout {cutout.size} -> {target}; preview -> {preview}; transparent pixels: {(alpha == 0).sum()}")


if __name__ == "__main__":
    main()
