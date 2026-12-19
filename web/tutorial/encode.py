"""Turns the PNGs from capture.e2e.ts (tutorial/out/) into the tutorial's WebP images.

Run from web/: python3 tutorial/encode.py  (needs Pillow)
"""
from pathlib import Path

from PIL import Image

OUT = Path(__file__).parent / 'out'
DEST = Path(__file__).parent.parent / 'src' / 'assets' / 'tutorial'
MAX_WIDTH = 1200  # desktop: over twice the frame's width (530 CSS px)
MAX_HEIGHT = 720  # desktop: over twice the frame's height (320 CSS px)
QUALITY = 95  # names and small text stay sharp

DEST.mkdir(parents=True, exist_ok=True)
total = 0
for png in sorted(OUT.glob('*.png')):
    image = Image.open(png).convert('RGB')
    # Phone shots stay at the iPhone's full 3x resolution: on a phone the frame is about
    # 340 CSS px wide, so 1170 px is what a 3x screen draws without blurring.
    phone = png.stem.endswith('-mobile')
    scale = 1 if phone else min(1, MAX_WIDTH / image.width, MAX_HEIGHT / image.height)
    if scale < 1:
        image = image.resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
    target = DEST / f'{png.stem}.webp'
    image.save(target, 'WEBP', quality=QUALITY, method=6)
    total += target.stat().st_size
    print(f'{target.name}: {image.width}x{image.height}, {target.stat().st_size // 1024} KB')
print(f'total {total // 1024} KB')
