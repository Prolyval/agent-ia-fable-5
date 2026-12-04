"""
Textures for the Skills Pack demo (numpy + Pillow, deterministic).

    python3 tools/gen_textures.py

    water_streaks.png  512²   falling-water sheet: R streaks, G foam, A coverage (tileable)  RGBA
    foam_ring.png      512²   ripple & foam decal: swirling foam ring                       RGBA
    rune_circle.png    1024²  targeting ground decal: rings, runes, ticks                   RGBA
    fire_ring.png      512²   jagged burning shockwave ring                                 RGBA
    scorch.png         512²   glowing scorch cracks (R heat, A mask)                        RGBA
    puff.png           256²   billow mask for smoke / mist / fire puffs (R density, G top light, A mask) RGBA
    cobble.png         512²   dark stone floor tile (tileable)                              RGB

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


def worley(size, cells, seed, f2=False):
    rng = np.random.default_rng(seed)
    pts = ((np.stack(np.meshgrid(np.arange(cells), np.arange(cells)), -1) + rng.random((cells, cells, 2))) / cells).reshape(-1, 2)
    u = (np.arange(size) + 0.5) / size
    X, Y = np.meshgrid(u, u)
    d1 = np.full((size, size), 9.0)
    d2 = np.full((size, size), 9.0)
    idx = np.zeros((size, size), dtype=int)
    for k, (px, py) in enumerate(pts):
        dx = np.abs(X - px)
        dy = np.abs(Y - py)
        d = np.sqrt(np.minimum(dx, 1 - dx) ** 2 + np.minimum(dy, 1 - dy) ** 2)
        closer = d < d1
        d2 = np.where(closer, d1, np.minimum(d2, d))
        idx = np.where(closer, k, idx)
        d1 = np.minimum(d1, d)
    return d1 * cells, d2 * cells, idx


def polar(s):
    u = (np.arange(s) + 0.5) / s * 2 - 1
    X, Y = np.meshgrid(u, -u)
    return X, Y, np.sqrt(X * X + Y * Y), np.arctan2(Y, X) / (2 * np.pi) + 0.5


def white(a):
    return np.dstack([np.ones_like(a)] * 3 + [a])


def make_water():
    s = 512
    rng = np.random.default_rng(3)
    X, Y = np.meshgrid(np.arange(s) / s, np.arange(s) / s)
    # vertical streaks: fbm stretched along y
    st = fbm(s, s, 48, 2, 3, 4)
    st2 = fbm(s, s, 96, 4, 2, 5)
    streak = np.clip((st - 0.35) * 2.2, 0, 1) ** 1.5 * 0.8 + np.clip((st2 - 0.5) * 3, 0, 1) * 0.5
    foam = np.clip((fbm(s, s, 16, 8, 4, 6) - 0.48) * 4, 0, 1)
    cover = np.clip(0.55 + (fbm(s, s, 24, 3, 3, 7) - 0.5) * 1.4 + streak * 0.4, 0, 1)
    save('water_streaks.png', np.dstack([np.clip(streak, 0, 1), foam, np.zeros_like(foam), cover]))


def make_foam_ring():
    s = 512
    X, Y, R, A = polar(s)
    n = fbm(s, s, 8, 8, 4, 11)
    phase = A * 3 + np.log(R + 0.05) * 1.6 + n * 0.6
    bands = (0.5 + 0.5 * np.cos(phase * 2 * np.pi * 2)) ** 3
    ring = np.exp(-((R - 0.62) / 0.22) ** 2)
    edge = np.exp(-((R - 0.86) / 0.025) ** 2) * (0.5 + n)
    foam = np.clip((n - 0.4) * 3, 0, 1)
    i = np.clip(ring * (bands * 0.8 + foam * 0.6) + edge * 0.6, 0, 1) * sstep(1.0, 0.93, R) * sstep(0.15, 0.35, R)
    save('foam_ring.png', white(i))


def make_runes():
    s = 1024
    X, Y, R, A = polar(s)

    def ring(c, w):
        return np.exp(-((R - c) / w) ** 2)

    i = ring(0.95, 0.006) + ring(0.92, 0.003) * 0.7 + ring(0.7, 0.006) + ring(0.66, 0.003) * 0.6
    i += ring(0.4, 0.008) * 0.8 + ring(0.2, 0.01)
    # glyph band between 0.72 and 0.9: procedural rune strokes per cell
    rng = np.random.default_rng(21)
    n = 28
    cell = np.floor(A * n).astype(int)
    lu = (A * n) % 1.0                      # 0..1 across the cell
    lv = (R - 0.73) / 0.16                  # 0..1 radially
    band = (lv > 0) & (lv < 1) & (lu > 0.15) & (lu < 0.85)
    glyph = np.zeros_like(R)
    for k in range(n):
        m = band & (cell == k)
        if not m.any():
            continue
        u = (lu[m] - 0.15) / 0.7
        v = lv[m]
        g = np.zeros_like(u)
        for _ in range(3):  # three strokes
            x0, y0, x1, y1 = rng.random(4)
            dx, dy = x1 - x0, y1 - y0
            t = np.clip(((u - x0) * dx + (v - y0) * dy) / (dx * dx + dy * dy + 1e-6), 0, 1)
            d = np.hypot(u - (x0 + t * dx), v - (y0 + t * dy))
            g = np.maximum(g, np.exp(-(d / 0.06) ** 2))
        glyph[m] = g
    i += glyph * 0.9
    # star polygon lines inside
    for k in range(6):
        a0 = k / 6 * 2 * np.pi
        a1 = (k + 2) / 6 * 2 * np.pi
        p0 = np.array([np.cos(a0), np.sin(a0)]) * 0.66
        p1 = np.array([np.cos(a1), np.sin(a1)]) * 0.66
        d = p1 - p0
        t = np.clip(((X - p0[0]) * d[0] + (Y - p0[1]) * d[1]) / (d @ d), 0, 1)
        dist = np.hypot(X - (p0[0] + t * d[0]), Y - (p0[1] + t * d[1]))
        i += np.exp(-(dist / 0.004) ** 2) * 0.6
    ticks = (((A * 120) % 1) < 0.3) * sstep(0.955, 0.96, R) * sstep(0.99, 0.985, R)
    i += ticks * 0.8
    save('rune_circle.png', white(np.clip(i, 0, 1) * sstep(1.0, 0.99, R)))


def make_fire_ring():
    s = 512
    X, Y, R, A = polar(s)
    n = fbm(s, s, 12, 12, 4, 31)
    rng = np.random.default_rng(32)
    jag = np.interp(A * 64, np.arange(65), rng.random(65))
    r0 = 0.8
    outer = r0 + 0.08 * jag + (n - 0.5) * 0.08
    body = sstep(r0 - 0.35, r0 - 0.02, R) * sstep(outer, outer - 0.06, R)
    edge = np.exp(-((R - (r0 - 0.02)) / 0.02) ** 2)
    i = np.clip(body * (0.35 + 0.8 * n) + edge, 0, 1)
    heat = np.clip(edge + body * n * 0.6, 0, 1)
    save('fire_ring.png', np.dstack([heat, heat, heat, i]))


def make_scorch():
    s = 512
    X, Y, R, A = polar(s)
    d1, d2, _ = worley(s, 9, 41)
    cr = np.exp(-(d2 - d1) * 14)
    n = fbm(s, s, 8, 8, 3, 42)
    radial = sstep(0.0, 0.12, np.abs(((A * 14 + n * 0.8) % 1) - 0.5) * -1 + 0.5) * 0
    fall = sstep(1.0, 0.25, R)
    heat = np.clip(cr * (0.6 + n * 0.6) * fall + sstep(0.35, 0.0, R) * 0.6, 0, 1)
    mask = np.clip(sstep(1.0, 0.5, R) * 0.85 + heat, 0, 1)
    save('scorch.png', np.dstack([heat, heat, heat, mask]))


def make_puff():
    s = 256
    X, Y, R, A = polar(s)
    n = fbm(s, s, 4, 4, 5, 51)
    lobes = 0.08 * np.cos(A * 2 * np.pi * 5 + 1.3) + 0.06 * np.cos(A * 2 * np.pi * 3)
    shape = 0.82 + lobes + (n - 0.5) * 0.35 - R
    mask = sstep(0.0, 0.12, shape)
    dens = np.clip(shape / 0.5, 0, 1) * (0.6 + 0.6 * n)
    light = np.clip(0.5 + Y * 0.45 + (n - 0.5) * 0.6, 0, 1)
    save('puff.png', np.dstack([np.clip(dens, 0, 1), light, n, mask]))


def make_cobble():
    s = 512
    d1, d2, idx = worley(s, 7, 61)
    edge = d2 - d1
    rng = np.random.default_rng(62)
    tone = rng.random(idx.max() + 1)[idx]
    n = fbm(s, s, 16, 16, 4, 63)
    stone = 0.2 + tone * 0.06 + (n - 0.5) * 0.08
    bevel = sstep(0.0, 0.18, edge)
    v = np.where(edge < 0.07, 0.06, stone * (0.75 + 0.25 * bevel))
    save('cobble.png', np.dstack([v, v * 0.98, v * 1.05]), 'RGB')


if __name__ == '__main__':
    make_water()
    make_foam_ring()
    make_runes()
    make_fire_ring()
    make_scorch()
    make_puff()
    make_cobble()
