"""Textures for the Golden Aura demo (deterministic, python3 + numpy + Pillow).

  sparkle.png   4-point star sprite with long thin rays (alpha in A)
  tiles.png     dark baseplate tile: rounded square, bevel highlight, gap (tileable)
  face.png      classic smile face decal (transparent)
noise_seamless.png is shared with the other demos (tileable fbm in RGB, worley in A).
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'textures')


def save(a, name, mode='RGBA'):
    Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8), mode).save(os.path.join(OUT, name))
    print('wrote', name)


def sparkle(n=256):
    y, x = (np.mgrid[0:n, 0:n] + 0.5) / n * 2 - 1
    r = np.hypot(x, y)
    ax, ay = np.abs(x), np.abs(y)
    ray_h = np.exp(-(ay / (0.012 + 0.05 * (1 - ax).clip(0))) ** 2) * (1 - ax).clip(0) ** 1.6
    ray_v = np.exp(-(ax / (0.012 + 0.05 * (1 - ay).clip(0))) ** 2) * (1 - ay).clip(0) ** 1.6
    # concave diamond core (the 4-point star body)
    star = np.clip(1 - (np.sqrt(ax) + np.sqrt(ay)) / 0.62, 0, 1) ** 0.8
    halo = np.exp(-(r / 0.16) ** 2) * 0.45
    a = np.clip(ray_h + ray_v + star + halo, 0, 1)
    core = np.clip(star * 1.4 + np.exp(-(r / 0.05) ** 2), 0, 1)
    rgb = np.stack([np.ones_like(a), 0.75 + 0.25 * core, 0.35 + 0.65 * core], -1)
    save(np.dstack([rgb, a]), 'sparkle.png')


def tiles(n=256):
    y, x = (np.mgrid[0:n, 0:n] + 0.5) / n
    # rounded square tile centred in the cell, 10% gap
    dx, dy = np.abs(x - 0.5), np.abs(y - 0.5)
    half, rad = 0.41, 0.08
    qx, qy = np.maximum(dx - (half - rad), 0), np.maximum(dy - (half - rad), 0)
    d = np.hypot(qx, qy) + np.minimum(np.maximum(dx - (half - rad), dy - (half - rad)), 0) - rad
    inside = np.clip(-d * n / 3, 0, 1)
    # bevel: lit top-left edge, dark bottom-right edge
    edge = np.clip(1 + d / 0.05, 0, 1) * inside
    light = edge * (((0.5 - x) + (0.5 - y)) * 1.6)
    rng = np.random.default_rng(3)
    grain = rng.random((n, n)) * 0.025
    base = 0.2 + 0.07 * inside + light * 0.08 + grain * inside
    gap = 0.075
    v = np.where(inside > 0, base, gap) * inside + gap * (1 - inside)
    rgb = np.stack([v * 1.04, v, v * 0.97], -1)
    save(rgb, 'tiles.png', 'RGB')


def face(n=256):
    im = Image.new('RGBA', (n * 4, n * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    s = n * 4
    for cx in (0.37, 0.63):
        d.ellipse([s * (cx - 0.035), s * 0.33, s * (cx + 0.035), s * 0.45], fill=(15, 15, 15, 255))
    d.arc([s * 0.27, s * 0.3, s * 0.73, s * 0.7], 25, 155, fill=(15, 15, 15, 255), width=int(s * 0.03))
    im = im.resize((n, n), Image.LANCZOS)
    im.save(os.path.join(OUT, 'face.png'))
    print('wrote face.png')


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    sparkle()
    tiles()
    face()
