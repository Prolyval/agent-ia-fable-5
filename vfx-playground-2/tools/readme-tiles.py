"""Tile the README images rendered by tools/readme-shots.mjs.

    python tools/readme-tiles.py id1 id2 ... id10

Writes docs/screenshots/banner.jpg (5x2 grid), thumbs/<id>.jpg and
variants.jpg (the three looks side by side). Plain tiling only: every pixel
is the renderer's own output.
"""
import os
import sys
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'screenshots')
ids = sys.argv[1:]
os.makedirs(os.path.join(ROOT, 'thumbs'), exist_ok=True)

# Thumbnails: centre crop 16:10 so the arena fills the cell.
for i in ids:
    im = Image.open(os.path.join(ROOT, f'{i}.jpg')).convert('RGB')
    w, h = im.size
    cw, ch = int(h * 1.6 * 0.86), int(h * 0.86)
    left, top = (w - cw) // 2, int(h * 0.07)
    im.crop((left, top, left + cw, top + ch)).resize((480, 300), Image.LANCZOS).save(
        os.path.join(ROOT, 'thumbs', f'{i}.jpg'), quality=86)

# Banner: 5 x 2 of the thumbnails with a 4 px gutter.
g = 4
tw, th = 480, 300
banner = Image.new('RGB', (5 * tw + 4 * g, 2 * th + g), (8, 10, 16))
for n, i in enumerate(ids[:10]):
    t = Image.open(os.path.join(ROOT, 'thumbs', f'{i}.jpg'))
    banner.paste(t, ((n % 5) * (tw + g), (n // 5) * (th + g)))
banner.resize((banner.width * 2 // 3, banner.height * 2 // 3), Image.LANCZOS).save(
    os.path.join(ROOT, 'banner.jpg'), quality=88)

# Three looks of one frozen frame.
vs = [Image.open(os.path.join(ROOT, f'variant-{k}.jpg')).convert('RGB') for k in range(3)]
w, h = vs[0].size
cw = int(w * 0.62)
crops = [v.crop(((w - cw) // 2, 0, (w + cw) // 2, h)) for v in vs]
strip = Image.new('RGB', (cw * 3 + 2 * g, h), (8, 10, 16))
for k, c in enumerate(crops):
    strip.paste(c, (k * (cw + g), 0))
strip.resize((strip.width * 3 // 4, strip.height * 3 // 4), Image.LANCZOS).save(
    os.path.join(ROOT, 'variants.jpg'), quality=88)
for k in range(3):
    os.remove(os.path.join(ROOT, f'variant-{k}.jpg'))
print('tiled', len(ids))
