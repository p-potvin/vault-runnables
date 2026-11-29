"""Draw the app icon (same geometry as icon.svg) and write the Windows icons. Pillow only.

    python assets/make_icons.py

icon.ico        window, taskbar, installer (16-256)
tray.ico        tray icon (16-64)
tray-alert.ico  tray icon with the alert dot (a failure not seen yet)
icon-256.png    for docs / README
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).parent
S = 16                                   # draw at 64 * 16 = 1024 px, then downsample
IRIS, BONE, ALERT = (110, 123, 242, 255), (248, 247, 244, 255), (244, 93, 107, 255)   # Vaultsqware iris / warm raised / signal alert


def mark(alert: bool = False) -> Image.Image:
    im = Image.new("RGBA", (64 * S, 64 * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([2 * S, 2 * S, 62 * S, 62 * S], radius=14 * S, fill=IRIS)
    d.polygon([(15 * S, 16.5 * S), (34 * S, 32 * S), (15 * S, 47.5 * S)], fill=BONE)
    # the svg's round join: soften the triangle's corners with small discs
    for x, y in ((15, 16.5), (34, 32), (15, 47.5)):
        d.ellipse([(x - 1.5) * S, (y - 1.5) * S, (x + 1.5) * S, (y + 1.5) * S], fill=BONE)
    d.rounded_rectangle([39 * S, 21 * S, 52 * S, 28 * S], radius=3.5 * S, fill=BONE)
    d.rounded_rectangle([39 * S, 36 * S, 52 * S, 43 * S], radius=3.5 * S, fill=BONE)
    if alert:
        d.ellipse([40 * S, 0, 64 * S, 24 * S], fill=BONE)                 # a bone ring so the dot reads on iris
        d.ellipse([43 * S, 3 * S, 61 * S, 21 * S], fill=ALERT)
    return im


def sizes(im: Image.Image, px: list[int]) -> list[Image.Image]:
    return [im.resize((p, p), Image.LANCZOS) for p in px]


def main() -> None:
    big = mark()
    big.resize((256, 256), Image.LANCZOS).save(HERE / "icon-256.png")
    ico = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    big.resize((256, 256), Image.LANCZOS).save(HERE / "icon.ico", sizes=[(p, p) for p in ico])
    tray = [16, 20, 24, 32, 40, 48, 64]
    big.resize((64, 64), Image.LANCZOS).save(HERE / "tray.ico", sizes=[(p, p) for p in tray])
    mark(alert=True).resize((64, 64), Image.LANCZOS).save(HERE / "tray-alert.ico", sizes=[(p, p) for p in tray])
    # previews for checking legibility at tray sizes
    strip = Image.new("RGBA", (16 + 24 + 32 + 48 + 64 + 64 + 7 * 8, 72), (237, 236, 232, 255))
    x = 8
    for i, p in enumerate([16, 24, 32, 48, 64]):
        strip.alpha_composite(big.resize((p, p), Image.LANCZOS), (x, 4))
        x += p + 8
    strip.alpha_composite(mark(True).resize((64, 64), Image.LANCZOS), (x, 4))
    strip.save(HERE / "preview.png")
    print("written:", ", ".join(f.name for f in sorted(HERE.glob("*.ico"))))


if __name__ == "__main__":
    main()
