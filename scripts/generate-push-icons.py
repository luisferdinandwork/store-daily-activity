# scripts/generate-push-icons.py
#
# Builds the PRISM icons used by web push notifications and the PWA manifest
# from the hexagon "P" mark (public/android-chrome-512x512.png, transparent
# background, transparent P cut-out). Run once after the logo changes:
#
#   python scripts/generate-push-icons.py
#
# Output (public/icons/):
#   push-icon-192.png   the picture beside the title (phone + desktop): the mark on
#                       white, kept inside the middle 64% so Android's round crop
#                       never cuts it
#   push-badge-96.png   Android status-bar icon: Android uses ONLY the alpha
#                       channel, so this is the mark as a white silhouette (the P
#                       cut-out stays see-through)
#   maskable-512.png    manifest "maskable" icon: the mark inside the 80% safe zone
#                       on white, so launchers may crop it to any shape

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'public' / 'android-chrome-512x512.png'
OUT = ROOT / 'public' / 'icons'


def mark() -> Image.Image:
    im = Image.open(SRC).convert('RGBA')
    return im.crop(im.split()[3].getbbox())


def placed(canvas: int, share: float, background) -> Image.Image:
    """The mark scaled so its longer side is `share` of the canvas, centred."""
    m = mark()
    scale = canvas * share / max(m.size)
    m = m.resize((round(m.width * scale), round(m.height * scale)), Image.LANCZOS)
    out = Image.new('RGBA', (canvas, canvas), background)
    out.alpha_composite(m, ((canvas - m.width) // 2, (canvas - m.height) // 2))
    return out


def silhouette(canvas: int, share: float) -> Image.Image:
    m = placed(canvas, share, (0, 0, 0, 0))
    alpha = m.split()[3].point(lambda a: 255 if a >= 128 else 0)
    white = Image.new('RGBA', m.size, (255, 255, 255, 0))
    white.putalpha(alpha)
    return white


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    placed(192, 0.64, (255, 255, 255, 255)).save(OUT / 'push-icon-192.png', optimize=True)
    silhouette(96, 0.84).save(OUT / 'push-badge-96.png', optimize=True)
    placed(512, 0.58, (255, 255, 255, 255)).save(OUT / 'maskable-512.png', optimize=True)
    for f in sorted(OUT.glob('*.png')):
        print(f.relative_to(ROOT), Image.open(f).size)


if __name__ == '__main__':
    main()
