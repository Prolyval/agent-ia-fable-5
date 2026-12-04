"""
Generate every texture used by the Energy Ball Explosion demo.

    python3 tools/gen_textures.py            # writes into ../textures

Procedural (numpy + Pillow), deterministic, tileable where it matters.

    noise_seamless.png  512²   R fbm · G fine fbm · B worley · A ridged          (tileable)
    crackle.png         512²   bright cell-edge energy web                         (tileable, gray)
    flare_star.png      512²   4-point star flare with soft core                   (RGBA)
    spark.png           64×256 elongated hot spark streak                          (RGBA)
    slash.png           64×512 tapered energy spike (thin, white centre)           (RGBA)
    splash_petal.png    256×512 anime splash petal: R heat, A mask                 (RGBA)
    shock_ring.png      512²   thin bright ring, sharp inside, soft outside        (RGBA)
    swirl.png           512²   spiral arms for the ground charge decal             (RGBA)
    energy_ramp.png     256×8  white -> pale gold -> gold -> amber -> brown        (RGB)
    grid_floor.png      256²   grey prototype floor tile with grid lines           (RGB, tileable)
"""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'textures')
os.makedirs(OUT, exist_ok=True)


def save(name, arr, mode='RGBA'):
    img = Image.fromarray(np.clip(arr * 255 + 0.5, 0, 255).astype(np.uint8), mode)
    img.save(os.path.join(OUT, name), optimize=True)
    print('wrote', name, img.size)


def smooth(t):
    return t * t * t * (t * (t * 6 - 15) + 10)


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def vnoise2(x, y, period, rng):
    lat = rng.random((period, period))
    xi = np.floor(x).astype(int)
    yi = np.floor(y).astype(int)
    xf = smooth(x - xi)
    yf = smooth(y - yi)
    x0, x1 = xi % period, (xi + 1) % period
    y0, y1 = yi % period, (yi + 1) % period
    a = lat[y0, x0] * (1 - xf) + lat[y0, x1] * xf
    b = lat[y1, x0] * (1 - xf) + lat[y1, x1] * xf
    return a * (1 - yf) + b * yf


def fbm2(w, h, base, octaves, seed, py=None):
    rng = np.random.default_rng(seed)
    X, Y = np.meshgrid(np.arange(w) / w, np.arange(h) / h)
    acc = np.zeros((h, w))
    amp, tot, p = 1.0, 0.0, base
    pyy = py or base
    for _ in range(octaves):
        acc += amp * vnoise2(X * p, Y * pyy, max(p, pyy), rng) if p == pyy else amp * vnoise2_rect(X * p, Y * pyy, p, pyy, rng)
        tot += amp
        amp *= 0.5
        p *= 2
        pyy *= 2
    return acc / tot


def vnoise2_rect(x, y, px, py, rng):
    lat = rng.random((py, px))
    xi = np.floor(x).astype(int)
    yi = np.floor(y).astype(int)
    xf = smooth(x - xi)
    yf = smooth(y - yi)
    x0, x1 = xi % px, (xi + 1) % px
    y0, y1 = yi % py, (yi + 1) % py
    a = lat[y0, x0] * (1 - xf) + lat[y0, x1] * xf
    b = lat[y1, x0] * (1 - xf) + lat[y1, x1] * xf
    return a * (1 - yf) + b * yf


def worley(size, cells, seed, f2=False):
    rng = np.random.default_rng(seed)
    pts = (np.stack(np.meshgrid(np.arange(cells), np.arange(cells)), -1) + rng.random((cells, cells, 2))) / cells
    pts = pts.reshape(-1, 2)
    u = (np.arange(size) + 0.5) / size
    X, Y = np.meshgrid(u, u)
    d1 = np.full((size, size), 9.0)
    d2 = np.full((size, size), 9.0)
    for px, py in pts:
        dx = np.abs(X - px)
        dy = np.abs(Y - py)
        dx = np.minimum(dx, 1 - dx)
        dy = np.minimum(dy, 1 - dy)
        d = np.sqrt(dx * dx + dy * dy)
        d2 = np.where(d < d1, d1, np.minimum(d2, d))
        d1 = np.minimum(d1, d)
    return (d1 * cells, d2 * cells) if f2 else d1 * cells


def polar(size):
    u = (np.arange(size) + 0.5) / size * 2 - 1
    X, Y = np.meshgrid(u, -u)
    return X, Y, np.sqrt(X * X + Y * Y), np.arctan2(Y, X)


# ---------------------------------------------------------------------------

def make_noise():
    s = 512
    r = fbm2(s, s, 4, 5, 11)
    g = fbm2(s, s, 16, 4, 12)
    b = np.clip(worley(s, 8, 13) / 1.1, 0, 1)
    a = 1 - np.abs(fbm2(s, s, 6, 5, 14) * 2 - 1)
    a = a ** 2
    norm = lambda v: (v - v.min()) / (v.max() - v.min())
    save('noise_seamless.png', np.dstack([norm(r), norm(g), b, norm(a)]))


def make_crackle():
    s = 512
    d1, d2 = worley(s, 10, 21, f2=True)
    edge = d2 - d1                          # 0 on cell borders
    web = np.exp(-edge * 18)                # thin bright lines
    d1b, d2b = worley(s, 22, 22, f2=True)
    web2 = np.exp(-(d2b - d1b) * 26) * 0.55
    jitter = fbm2(s, s, 8, 3, 23)
    v = np.clip((web + web2) * (0.55 + jitter * 0.9), 0, 1)
    save('crackle.png', v, 'L')


def make_flare():
    s = 512
    X, Y, R, A = polar(s)
    core = np.exp(-R * R * 60) + 0.45 * np.exp(-R * R * 9)
    # 4 thin spikes (horizontal, vertical) + 4 fainter diagonal ones
    def spike(ax, ay, width, length):
        along = np.abs(X * ax + Y * ay)
        across = np.abs(-X * ay + Y * ax)
        return np.exp(-across / (width * (1 - np.clip(along / length, 0, 1)) + 1e-4)) * np.clip(1 - along / length, 0, 1) ** 1.4
    sp = spike(1, 0, 0.022, 1.0) + spike(0, 1, 0.022, 1.0)
    d = np.sqrt(0.5)
    sp2 = (spike(d, d, 0.012, 0.55) + spike(d, -d, 0.012, 0.55)) * 0.45
    halo = np.exp(-((R - 0.32) ** 2) * 900) * 0.18
    i = np.clip(core + sp + sp2 + halo, 0, 1)
    col = np.dstack([np.ones_like(i), 0.92 - 0.12 * (1 - i), 0.72 - 0.35 * (1 - i)])
    save('flare_star.png', np.dstack([col, i]))


def make_spark():
    w, h = 64, 256
    u = (np.arange(w) + 0.5) / w * 2 - 1
    v = (np.arange(h) + 0.5) / h            # 0 top (head) -> 1 tail
    U, V = np.meshgrid(u, v)
    width = 0.12 + 0.55 * (1 - V) ** 2
    body = np.exp(-(U / width) ** 2 * 3) * (1 - V) ** 0.7 * sstep(0.0, 0.08, V)
    head = np.exp(-((U * 3) ** 2 + ((V - 0.12) * 7) ** 2))
    a = np.clip(body + head * 0.8, 0, 1)
    hot = np.clip(body * 1.4 + head, 0, 1)
    col = np.dstack([np.ones_like(a), 0.72 + 0.28 * hot, 0.3 + 0.65 * hot ** 2])
    save('spark.png', np.dstack([col, a]))


def make_slash():
    w, h = 64, 512
    u = (np.arange(w) + 0.5) / w * 2 - 1
    v = (np.arange(h) + 0.5) / h
    U, V = np.meshgrid(u, v)
    prof = np.sin(np.clip(V, 0, 1) * np.pi) ** 0.6 * (0.35 + 0.65 * V)   # thicker towards the far end
    width = 0.05 + 0.9 * prof
    core = np.exp(-(U / (width * 0.25 + 1e-3)) ** 2)
    glow = np.exp(-(U / (width + 1e-3)) ** 2 * 2.5) * 0.6
    a = np.clip((core + glow) * sstep(0.0, 0.25, V) * sstep(1.0, 0.82, V), 0, 1)
    col = np.dstack([np.ones_like(a), 0.8 + 0.2 * core, 0.45 + 0.55 * core])
    save('slash.png', np.dstack([col, a]))


def make_petal():
    """Anime splash petal: rises from the ground, ends in three sharp flame points."""
    w, h = 256, 512
    u = (np.arange(w) + 0.5) / w * 2 - 1
    v = (np.arange(h) + 0.5) / h
    U, V = np.meshgrid(u, v)
    V = V[::-1]                              # row 0 = tip, bottom row = base (v=0)
    n = fbm2(w, h, 4, 4, 31, py=8)
    au = np.abs(U + (n - 0.5) * 0.12)
    top = 0.50 + 0.46 * np.exp(-(au / 0.16) ** 2) + 0.30 * np.exp(-((au - 0.58) / 0.13) ** 2)
    width = 0.80 + 0.12 * np.sin(np.clip(V, 0, 1) * np.pi) - 0.1 * V
    d_top = top - V
    d_side = width - au
    shape = np.minimum(d_top * 1.6, d_side)
    mask = sstep(0.0, 0.025, shape)
    heat = np.clip(shape / 0.32, 0, 1) ** 0.8
    heat = np.clip(heat * (0.75 + 0.25 * (1 - V)) + (n - 0.5) * 0.2, 0, 1)
    erode = np.clip(V / 0.95 + (n - 0.5) * 0.35, 0, 1)   # tips burn away first
    save('splash_petal.png', np.dstack([heat, erode, n, mask]))


def make_ring():
    s = 512
    X, Y, R, A = polar(s)
    r0 = 0.82
    inner = sstep(r0 - 0.02, r0, R) * (1 - sstep(r0, r0 + 0.01, R))
    outer = np.exp(-np.clip(r0 - R, 0, None) * 9) * sstep(0.2, r0, R) * (1 - sstep(r0, r0 + 0.01, R))
    rng = np.random.default_rng(41)
    ang = (A / (2 * np.pi) + 0.5) * 96
    streak = 0.65 + 0.35 * np.interp(ang, np.arange(97), rng.random(97))
    edge = np.exp(-((R - r0) / 0.012) ** 2)
    i = np.clip((outer * 0.55 * streak + edge) * (1 - sstep(r0 + 0.005, r0 + 0.04, R)), 0, 1)
    i = np.maximum(i, inner * 0.0)
    col = np.dstack([np.ones_like(i), 0.82 + 0.18 * edge, 0.42 + 0.5 * edge])
    save('shock_ring.png', np.dstack([col, i]))


def make_swirl():
    s = 512
    X, Y, R, A = polar(s)
    arms = 5
    phase = A * arms + np.log(R + 0.04) * 9.0
    band = 0.5 + 0.5 * np.cos(phase)
    band = band ** 6
    rng = np.random.default_rng(51)
    n = fbm2(s, s, 6, 3, 52)
    fall = sstep(1.0, 0.55, R) * sstep(0.08, 0.3, R)
    ring = np.exp(-((R - 0.92) / 0.015) ** 2) * 0.8 + np.exp(-((R - 0.86) / 0.006) ** 2) * 0.6
    i = np.clip(band * fall * (0.6 + 0.6 * n) + ring * sstep(1.0, 0.9, R + 0.02), 0, 1)
    col = np.dstack([np.ones_like(i), 0.78 + 0.2 * i, 0.38 + 0.4 * i])
    save('swirl.png', np.dstack([col, i]))


def make_ramp():
    stops = [
        (0.00, (1.00, 1.00, 0.97)),
        (0.18, (1.00, 0.95, 0.70)),
        (0.40, (1.00, 0.78, 0.30)),
        (0.62, (0.95, 0.52, 0.10)),
        (0.82, (0.55, 0.22, 0.04)),
        (1.00, (0.18, 0.06, 0.02)),
    ]
    x = np.linspace(0, 1, 256)
    rgb = np.stack([np.interp(x, [s[0] for s in stops], [s[1][c] for s in stops]) for c in range(3)], -1)
    save('energy_ramp.png', np.repeat(rgb[None], 8, 0), 'RGB')


def make_grid():
    s = 256
    u = (np.arange(s) + 0.5) / s
    X, Y = np.meshgrid(u, u)
    n = fbm2(s, s, 8, 3, 61)
    base = 0.36 + (n - 0.5) * 0.03
    def line(c, w):
        d = np.minimum(np.abs(c - 0.0), np.abs(c - 1.0))
        d = np.minimum(d, np.abs(c - 0.5))
        return d
    major = np.minimum(np.minimum(X, 1 - X), np.minimum(Y, 1 - Y))
    minor = np.minimum(np.abs(X - 0.5), np.abs(Y - 0.5))
    v = base - 0.12 * np.exp(-(major / 0.006) ** 2) - 0.05 * np.exp(-(minor / 0.004) ** 2)
    save('grid_floor.png', np.dstack([v, v, v * 1.02]), 'RGB')


if __name__ == '__main__':
    make_noise()
    make_crackle()
    make_flare()
    make_spark()
    make_slash()
    make_petal()
    make_ring()
    make_swirl()
    make_ramp()
    make_grid()
