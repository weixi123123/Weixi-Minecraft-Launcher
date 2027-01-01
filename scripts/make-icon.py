"""Generate the WCL sakura app icon and UI logo from the supplied artwork.

Source: docs/logo/wcl-logo-original.jpg (user-provided WCL cherry blossom logo).
Run: python scripts/make-icon.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "docs" / "logo" / "wcl-logo-original.jpg"
BUILD = ROOT / "build"
ASSETS = ROOT / "src" / "assets"
ICON_SIZE = 1024
# Tight square crop around the circular WCL emblem and blossoms. The tile keeps
# the original taupe background so the supplied artwork stays recognisable.
CROP_BOX = (196, 170, 1104, 1078)


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def main() -> None:
    if not SOURCE.exists():
        raise FileNotFoundError(f"Missing source logo: {SOURCE}")
    source = Image.open(SOURCE).convert("RGB")
    cropped = source.crop(CROP_BOX)
    icon = cropped.resize((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS).convert("RGBA")
    icon.putalpha(rounded_mask(ICON_SIZE, 176))
    icon.save(BUILD / "icon.png")
    icon.resize((512, 512), Image.Resampling.LANCZOS).save(BUILD / "icon-512.png")
    icon.save(
        BUILD / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # UI mark: same crop, 512px transparent-corner PNG imported by Logo.tsx.
    ui = cropped.resize((512, 512), Image.Resampling.LANCZOS).convert("RGBA")
    ui.putalpha(rounded_mask(512, 88))
    ASSETS.mkdir(parents=True, exist_ok=True)
    ui.save(ASSETS / "wcl-logo.png")

    preview = ROOT / "docs" / "logo" / "wcl-logo-icon-512.png"
    ui.save(preview)

    print("Generated", BUILD / "icon.png", BUILD / "icon-512.png", BUILD / "icon.ico", ASSETS / "wcl-logo.png", preview)


if __name__ == "__main__":
    main()
