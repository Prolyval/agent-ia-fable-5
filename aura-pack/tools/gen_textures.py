"""
Textures for the Aura Pack demo (numpy + Pillow, deterministic).

    python3 tools/gen_textures.py

    feather.png   256x512 wing blade: flame-shaped feather, A mask, R rim distance, G vein
    sparkle.png   128²    four-point twinkle star
    shard.png     64x128  crystal shard (diamond with facets)
    streaks.png   1024x64 tileable horizontal streak lines (accretion disk / swirl rings)

noise_seamless.png, flare_star.png and spark.png are shared with energy-ball-explosion.
"""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'textures')


def save(name, arr, mode='RGBA'):
    Image.fromarray(np.clip(arr * 255 + 0.5, 0, 255).astype(np.uint8), mode).save(os.path.join(OUT, name), optimize=True)
    print('wrote', name)


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def smooth(t):
    return t * t * t * (t * (t * 6 - 15) + 10)


def vnoise(x, y, px, py, rng):
    lat = rng.random((py, px))
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
    xf, yf = smooth(x - xi), smooth(y - yi)
    x0, x1, y0, y1 = xi % px, (xi + 1) % px, yi % py, (yi + 1) % py
    a = lat[y0, x0] * (1 - xf) + lat[y0, x1] * xf
    b = lat[y1, x0] * (1 - xf) + lat[y1, x1] * xf
    return a * (1 - yf) + b * yf


def fbm(w, h, px, py, octaves, seed):
    rng = np.random.default_rng(seed)
    X, Y = np.meshgrid(np.arange(w) / w, np.arange(h) / h)
    acc, amp, tot = 0, 1.0, 0
    for _ in range(octaves):
        acc = acc + amp * vnoise(X * px, Y * py, px, py, rng)
        tot += amp
        amp *= 0.5
        px *= 2
        py *= 2
    return acc / tot


def make_feather():
    """A long flame-like wing blade: wide near the root, curved tip, wavy edges."""
    w, h = 256, 512
    u = (np.arange(w) + 0.5) / w * 2 - 1
    v = (np.arange(h) + 0.5) / h
    U, V = np.meshgrid(u, v)
    V = V[::-1]                       # v = 0 root (bottom row), 1 tip
    n = fbm(w, h, 4, 8, 4, 3)
    centre = 0.18 * np.sin(V * 2.6) * V          # blade bends to one side
    width = (0.25 + 0.75 * np.sin(np.clip(V, 0, 1) * np.pi * 0.92) ** 0.7) * (1 - V ** 4)
    width = width * (0.88 + 0.24 * (n - 0.5) * 2) + 0.04 * np.sin(V * 40 + n * 6)
    d = width - np.abs(U - centre)
    mask = sstep(0.0, 0.03, d) * sstep(0.0, 0.04, V)
    rim = np.clip(1 - d / 0.22, 0, 1) * mask
    vein = np.exp(-((U - centre) / 0.05) ** 2) * (1 - V) * mask
    save('feather.png', np.dstack([rim, vein, n, mask]))


def make_sparkle():
    s = 128
    u = (np.arange(s) + 0.5) / s * 2 - 1
    X, Y = np.meshgrid(u, u)
    R = np.sqrt(X * X + Y * Y)
    ax, ay = np.abs(X), np.abs(Y)
    star = np.exp(-ax * ay * 260) * np.clip(1 - R, 0, 1) ** 2
    core = np.exp(-R * R * 70)
    i = np.clip(star * 1.2 + core, 0, 1)
    save('sparkle.png', np.dstack([np.ones_like(i), np.ones_like(i), np.ones_like(i), i]))


def make_shard():
    w, h = 64, 128
    u = (np.arange(w) + 0.5) / w * 2 - 1
    v = (np.arange(h) + 0.5) / h * 2 - 1
    U, V = np.meshgrid(u, v)
    d = 1 - (np.abs(U) / 0.8 + np.abs(V))          # diamond
    mask = sstep(0.0, 0.05, d)
    facet = np.where(U > 0, 0.95, 0.6) * np.where(V > 0, 0.85, 1.0)
    edge = np.clip(1 - d / 0.18, 0, 1) * mask
    i = np.clip(facet * 0.7 + edge * 0.6, 0, 1)
    save('shard.png', np.dstack([i, i, i, mask]))


def make_streaks():
    w, h = 1024, 64
    rng = np.random.default_rng(9)
    X, Y = np.meshgrid(np.arange(w) / w, (np.arange(h) + 0.5) / h)
    acc = np.zeros((h, w))
    for _ in range(26):
        y0 = rng.random()
        thick = 0.006 + rng.random() * 0.018
        length = 0.15 + rng.random() * 0.55
        x0 = rng.random()
        dx = (X - x0) % 1.0
        along = np.clip(dx / length, 0, 1)
        env = np.where(dx < length, np.sin(along * np.pi) ** 0.6 * (0.4 + 0.6 * along), 0)
        dy = np.abs(Y - y0)
        dy = np.minimum(dy, 1 - dy)
        acc += np.exp(-(dy / thick) ** 2) * env * (0.5 + 0.5 * rng.random())
    i = np.clip(acc, 0, 1)
    save('streaks.png', np.dstack([i, i, i]), 'RGB')


if __name__ == '__main__':
    make_feather()
    make_sparkle()
    make_shard()
    make_streaks()
