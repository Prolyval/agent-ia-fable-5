"""
Generate every texture used by the Gold / Silver Aura demo.

    python3 tools/gen_textures.py            # writes into ../textures

numpy + Pillow only, deterministic. All sprites/ribbons are white (tinted in the
shaders by the gold or silver palette) with a real alpha channel.

    noise_seamless.png   512²     R fbm · G fine fbm · B worley · A ridged (tileable)
    ribbon_flow.png      512x128  soft molten ribbon, wispy flame edges (tileable in x)   RGBA
    ribbon_sharp.png     512x64   sharp luminous streak with gaps (tileable in x)         RGBA
    spark.png            64x256   stretched spark                                         RGBA
    dust.png             64²      fine sparkle dust with a tiny cross                     RGBA
    fragment.png         64x96    faceted metallic fragment (R = facet shade)             RGBA
    ground_ring.png      1024²    ornate ground circle: rings, ticks, dashes, diamonds    RGBA
    ripple_ring.png      512²     one ripple: sharp leading edge, soft trail inside       RGBA
    baseplate_stud.png   128²     dark baseplate stud tile (tileable)                     RGB
"""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'textures')
os.makedirs(OUT, exist_ok=True)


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
    """Tileable fbm on a w×h image with px×py base lattice cells."""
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


def worley(size, cells, seed):
    rng = np.random.default_rng(seed)
    pts = ((np.stack(np.meshgrid(np.arange(cells), np.arange(cells)), -1) + rng.random((cells, cells, 2))) / cells).reshape(-1, 2)
    u = (np.arange(size) + 0.5) / size
    X, Y = np.meshgrid(u, u)
    d = np.full((size, size), 9.0)
    for px, py in pts:
        dx = np.abs(X - px)
        dy = np.abs(Y - py)
        d = np.minimum(d, np.sqrt(np.minimum(dx, 1 - dx) ** 2 + np.minimum(dy, 1 - dy) ** 2))
    return np.clip(d * cells / 1.1, 0, 1)


def norm(v):
    return (v - v.min()) / (v.max() - v.min())


def white(a):
    return np.dstack([np.ones_like(a), np.ones_like(a), np.ones_like(a), a])


# ---------------------------------------------------------------------------

def make_noise():
    s = 512
    r = norm(fbm(s, s, 4, 4, 5, 11))
    g = norm(fbm(s, s, 16, 16, 4, 12))
    b = worley(s, 8, 13)
    a = norm((1 - np.abs(fbm(s, s, 6, 6, 5, 14) * 2 - 1)) ** 2)
    save('noise_seamless.png', np.dstack([r, g, b, a]))


def make_ribbon_flow():
    w, h = 512, 128
    u = np.arange(w) / w
    v = (np.arange(h) + 0.5) / h * 2 - 1
    U, V = np.meshgrid(u, v)
    n = fbm(w, h, 6, 2, 4, 21)                      # tileable in x
    n2 = fbm(w, h, 14, 3, 3, 22)
    centre = (n - 0.5) * 0.45
    d = np.abs(V - centre)
    width = 0.32 + 0.45 * n2
    body = sstep(width, width * 0.25, d)
    core = np.exp(-(d / 0.06) ** 2) * (0.6 + 0.4 * n2)
    wisps = sstep(0.55, 0.85, n2) * sstep(0.9, 0.3, d) * 0.5
    a = np.clip(body * (0.35 + 0.65 * n) + core + wisps, 0, 1) * sstep(1.0, 0.8, np.abs(V))
    hot = np.clip(core + body * 0.25, 0, 1)
    save('ribbon_flow.png', np.dstack([hot, hot, hot, a]))


def make_ribbon_sharp():
    w, h = 512, 64
    u = np.arange(w) / w
    v = (np.arange(h) + 0.5) / h * 2 - 1
    U, V = np.meshgrid(u, v)
    rng = np.random.default_rng(31)
    k = 9
    cuts = np.sort(rng.random(k))
    seg = np.zeros_like(U)
    for i in range(k):
        a, b = cuts[i], cuts[(i + 1) % k] + (1 if i == k - 1 else 0)
        gap = 0.012 + rng.random() * 0.03
        x = (U - a) % 1.0
        L = (b - a) - gap
        t = np.clip(x / L, 0, 1)
        seg = np.maximum(seg, np.where(x < L, (0.35 + 0.65 * t) * sstep(0, 0.04, t) * sstep(1, 0.97, t), 0))
    line = np.exp(-(V / 0.09) ** 2)
    halo = np.exp(-(V / 0.35) ** 2) * 0.35
    a = np.clip((line + halo) * seg, 0, 1)
    hot = np.clip(line * seg * 1.2, 0, 1)
    save('ribbon_sharp.png', np.dstack([hot, hot, hot, a]))


def make_spark():
    w, h = 64, 256
    U, V = np.meshgrid((np.arange(w) + 0.5) / w * 2 - 1, (np.arange(h) + 0.5) / h)
    width = 0.1 + 0.5 * (1 - V) ** 2
    body = np.exp(-(U / width) ** 2 * 3) * (1 - V) ** 0.8 * sstep(0.0, 0.06, V)
    head = np.exp(-((U * 3) ** 2 + ((V - 0.1) * 7) ** 2))
    a = np.clip(body + head * 0.8, 0, 1)
    hot = np.clip(body * 1.3 + head, 0, 1)
    save('spark.png', np.dstack([hot * 0.5 + 0.5, hot * 0.5 + 0.5, hot * 0.5 + 0.5, a]))


def make_dust():
    s = 64
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    R = np.sqrt(X * X + Y * Y)
    core = np.exp(-R * R * 40)
    cross = np.exp(-np.abs(X * Y) * 400) * np.clip(1 - R, 0, 1) ** 3 * 0.8
    halo = np.exp(-R * R * 7) * 0.18
    save('dust.png', white(np.clip(core + cross + halo, 0, 1)))


def make_fragment():
    w, h = 64, 96
    U, V = np.meshgrid((np.arange(w) + 0.5) / w * 2 - 1, (np.arange(h) + 0.5) / h * 2 - 1)
    # irregular quad: four corners
    P = np.array([[0.05, -0.95], [0.85, -0.15], [0.15, 0.95], [-0.8, 0.1]])
    inside = np.ones_like(U, dtype=bool)
    dmin = np.full(U.shape, 9.0)
    for i in range(4):
        a, b = P[i], P[(i + 1) % 4]
        e = b - a
        nrm = np.array([e[1], -e[0]]) / np.hypot(*e)
        d = (U - a[0]) * nrm[0] + (V - a[1]) * nrm[1]
        inside &= d < 0
        dmin = np.minimum(dmin, -d)
    mask = sstep(0.0, 0.04, dmin) * inside
    # facets split by the two diagonals
    s1 = (U - P[0][0]) * (P[2][1] - P[0][1]) - (V - P[0][1]) * (P[2][0] - P[0][0])
    s2 = (U - P[1][0]) * (P[3][1] - P[1][1]) - (V - P[1][1]) * (P[3][0] - P[1][0])
    facet = np.where(s1 > 0, np.where(s2 > 0, 1.0, 0.62), np.where(s2 > 0, 0.78, 0.45))
    edge = np.clip(1 - dmin / 0.12, 0, 1) * mask
    shade = np.clip(facet * 0.8 + edge * 0.5, 0, 1)
    save('fragment.png', np.dstack([shade, shade, shade, mask]))


def make_ground_ring():
    s = 1024
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, -((np.arange(s) + 0.5) / s * 2 - 1))
    R = np.sqrt(X * X + Y * Y)
    A = np.arctan2(Y, X) / (2 * np.pi) + 0.5          # 0..1

    def ring(c, w):
        return np.exp(-((R - c) / w) ** 2)

    i = ring(0.94, 0.006) + ring(0.9, 0.003) * 0.7
    i += ring(0.78, 0.01) * 0.9
    ticks = (np.abs(((A * 72) % 1) - 0.5) > 0.42) * sstep(0.8, 0.81, R) * sstep(0.88, 0.87, R)
    i += ticks * 0.8
    dash = (((A * 24) % 1) < 0.62) * ring(0.66, 0.006)
    i += dash
    # diamonds on a ring
    k = 8
    ad = ((A * k) % 1 - 0.5) / k * 2 * np.pi * 0.72
    dd = np.abs(ad) * 4.0 + np.abs(R - 0.72) * 9.0
    i += sstep(0.13, 0.08, dd) * 1.0
    i += ring(0.5, 0.004) * 0.6 + ring(0.46, 0.008) * 0.5
    arcs = (((A * 3) % 1) < 0.7) * ring(0.36, 0.005)
    i += arcs
    i += ring(0.22, 0.012) * 0.8
    i *= sstep(1.0, 0.97, R)
    save('ground_ring.png', white(np.clip(i, 0, 1)))


def make_ripple():
    s = 512
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    R = np.sqrt(X * X + Y * Y)
    r0 = 0.9
    edge = np.exp(-((R - r0) / 0.012) ** 2)
    trail = np.exp(-np.clip(r0 - R, 0, None) * 11) * (R < r0) * 0.45
    second = np.exp(-((R - 0.8) / 0.006) ** 2) * 0.35
    save('ripple_ring.png', white(np.clip(edge + trail + second, 0, 1) * sstep(1.0, 0.95, R)))


def make_stud():
    s = 128
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    r = np.sqrt(X * X + Y * Y)
    base = 0.17 + 0.01 * np.random.default_rng(5).random((s, s))
    edge = np.maximum(np.abs(X), np.abs(Y))
    base = base - 0.05 * np.clip((edge - 0.93) / 0.07, 0, 1)
    stud = r < 0.5
    top = 0.23 + 0.05 * (-(X + Y) / 1.4)
    ring = np.clip(1 - np.abs(r - 0.5) / 0.04, 0, 1)
    shadow = np.clip(1 - (r - 0.5) / 0.18, 0, 1) * (r >= 0.5) * np.clip((X + Y) * 0.8 + 0.4, 0, 1)
    v = np.where(stud, top, base - 0.06 * shadow) - 0.05 * ring * (X + Y > 0) + 0.04 * ring * (X + Y <= 0)
    save('baseplate_stud.png', np.stack([v, v, v * 1.05], -1), 'RGB')


if __name__ == '__main__':
    make_noise()
    make_ribbon_flow()
    make_ribbon_sharp()
    make_spark()
    make_dust()
    make_fragment()
    make_ground_ring()
    make_ripple()
    make_stud()
