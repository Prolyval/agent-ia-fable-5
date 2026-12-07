"""
Generate every texture used by the Fire Style fireball demo.

    python3 tools/gen_textures.py            # writes into ../textures

All textures are procedural (numpy + Pillow), deterministic (fixed seeds) and
tileable where it matters. Nothing is downloaded.

    noise_seamless.png   512²  R fbm · G fine fbm · B worley cells · A ridged   (tileable)
    flame_flipbook.png   1024² 8×8 frames of a looping cel-shaded flame          (RGBA)
    flame_mask.png       256×512 one curling flame tongue: RGB heat, A mask      (RGBA)
    ember.png            64²   stretched spark sprite                            (RGBA)
    shockwave_ring.png   512²  jagged fire ring with radial streaks              (RGBA)
    ground_cracks.png    1024² glowing crack network for the impact scorch       (RGBA)
    fire_ramp.png        256×8 posterised anime fire palette (left = hottest)    (RGB)
    baseplate_stud.png   128²  one stud tile of a dark baseplate                 (RGB, tileable)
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


# ---------------------------------------------------------------------------
# Periodic value noise (2D and 3D) — tileable by construction
# ---------------------------------------------------------------------------

def vnoise2(x, y, period, rng):
    """Value noise on a `period`×`period` lattice that wraps."""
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


def fbm2(size, base_period, octaves, seed):
    rng = np.random.default_rng(seed)
    u = np.arange(size) / size
    X, Y = np.meshgrid(u, u)
    acc = np.zeros((size, size))
    amp, tot, p = 1.0, 0.0, base_period
    for _ in range(octaves):
        acc += amp * vnoise2(X * p, Y * p, p, rng)
        tot += amp
        amp *= 0.5
        p *= 2
    return acc / tot


def worley2(size, cells, seed):
    """Tileable F1 worley: distance to the nearest feature point, wrapped."""
    rng = np.random.default_rng(seed)
    pts = (np.stack(np.meshgrid(np.arange(cells), np.arange(cells)), -1) + rng.random((cells, cells, 2))) / cells
    pts = pts.reshape(-1, 2)
    u = (np.arange(size) + 0.5) / size
    X, Y = np.meshgrid(u, u)
    d = np.full((size, size), 9.0)
    for px, py in pts:
        dx = np.abs(X - px)
        dy = np.abs(Y - py)
        dx = np.minimum(dx, 1 - dx)
        dy = np.minimum(dy, 1 - dy)
        d = np.minimum(d, np.sqrt(dx * dx + dy * dy))
    return np.clip(d * cells / 1.1, 0, 1)


def vnoise3(x, y, z, px, py, pz, lat):
    xi, yi, zi = (np.floor(v).astype(int) for v in (x, y, z))
    xf, yf, zf = smooth(x - xi), smooth(y - yi), smooth(z - zi)
    out = 0
    for dz in (0, 1):
        wz = zf if dz else 1 - zf
        for dy in (0, 1):
            wy = yf if dy else 1 - yf
            for dx in (0, 1):
                wx = xf if dx else 1 - xf
                out = out + lat[(zi + dz) % pz, (yi + dy) % py, (xi + dx) % px] * wx * wy * wz
    return out


# ---------------------------------------------------------------------------
# Anime fire palette (hard bands)
# ---------------------------------------------------------------------------

PALETTE = [  # (heat threshold, rgb) from hottest to coldest
    (0.80, (1.00, 0.98, 0.86)),  # white-hot core
    (0.62, (1.00, 0.88, 0.32)),  # yellow
    (0.44, (1.00, 0.60, 0.10)),  # orange
    (0.26, (0.96, 0.30, 0.05)),  # red-orange
    (0.12, (0.78, 0.10, 0.04)),  # red
]
OUTLINE = (0.32, 0.03, 0.02)    # dark red ink line around every flame
EDGE = 0.07                     # heat below this is empty


def paint(heat, aa=0.02):
    """Posterise a 0..1 heat field into anime fire colours with an ink outline."""
    h = heat
    rgb = np.zeros(h.shape + (3,))
    rgb[:] = OUTLINE
    for thr, col in reversed(PALETTE):
        m = np.clip((h - thr) / aa + 0.5, 0, 1)[..., None]
        rgb = rgb * (1 - m) + np.array(col) * m
    a = np.clip((h - EDGE) / aa + 0.5, 0, 1)
    return np.concatenate([rgb, a[..., None]], -1)


# ---------------------------------------------------------------------------
# 1. seamless noise
# ---------------------------------------------------------------------------

def make_noise():
    n = 512
    r = fbm2(n, 4, 6, 1)
    g = fbm2(n, 8, 5, 2)
    b = 1 - worley2(n, 10, 3)
    ridge = 1 - np.abs(fbm2(n, 6, 5, 4) * 2 - 1)
    norm = lambda v: (v - v.min()) / (v.max() - v.min())
    save('noise_seamless.png', np.stack([norm(r), norm(g), norm(b), norm(ridge) ** 1.5], -1))


# ---------------------------------------------------------------------------
# 2. flame flipbook — 8×8 looping cel-shaded flame
# ---------------------------------------------------------------------------

def make_flipbook():
    frames, grid, fs = 64, 8, 128
    rng = np.random.default_rng(7)
    PX, PY, PZ = 6, 6, 8
    lat = rng.random((PZ, PY, PX))
    u = (np.arange(fs) + 0.5) / fs
    X, Y = np.meshgrid(u * 2 - 1, 1 - u)  # x in -1..1, y 0 (bottom) .. 1 (top)
    sheet = np.zeros((fs * grid, fs * grid, 4))
    for f in range(frames):
        t = f / frames
        # noise rising through the flame; the time axis is periodic, so frame 64 == frame 0
        z = t * PZ
        n1 = vnoise3((X + 1) * 1.5, (Y - t) * PY, z, PX, PY, PZ, lat)
        n2 = vnoise3((X + 1) * 3.0 + 1.7, (Y * 2 - t * 2) * PY, z * 1 + 3.3, PX, PY, PZ, lat)
        sway = (n1 - 0.5) * 0.55 * Y
        xx = X - sway
        # teardrop body: wide at the base, a hooked sharp tip on top
        width = 0.95 * np.sqrt(np.clip(1 - Y, 0, 1)) * np.clip(Y * 3.2 + 0.3, 0, 1)
        body = 1 - np.abs(xx) / np.maximum(width, 1e-3)
        heat = body * (0.75 + 0.5 * (1 - Y)) - (n2 - 0.5) * 0.65 * (0.4 + Y)
        heat *= np.clip((0.98 - Y) * 6, 0, 1)
        img = paint(np.clip(heat, 0, 1))
        r, c = divmod(f, grid)
        sheet[r * fs:(r + 1) * fs, c * fs:(c + 1) * fs] = img
    save('flame_flipbook.png', sheet)


# ---------------------------------------------------------------------------
# 3. flame mask — one curling flame tongue
# ---------------------------------------------------------------------------

def make_flame_mask():
    w, h = 256, 512
    X, Y = np.meshgrid((np.arange(w) + 0.5) / w * 2 - 1, 1 - (np.arange(h) + 0.5) / h)
    # spine curls to one side toward the tip, like a hooked anime flame
    spine = 0.5 * np.sin(Y * 3.0) * Y ** 1.2 + 0.25 * Y ** 3
    width = 0.85 * (1 - Y) ** 0.75 * np.clip(Y * 5 + 0.2, 0, 1)
    d = np.abs(X - spine) / np.maximum(width, 1e-3)
    # serrated inner edge: little flame barbs along one side
    barbs = 0.18 * np.clip(np.sin(Y * 38) , 0, 1) * (X > spine) * (1 - Y)
    heat = np.clip(1 - d - barbs, 0, 1)
    mask = np.clip((heat - 0.02) / 0.03, 0, 1)
    save('flame_mask.png', np.stack([heat, heat, heat, mask], -1))


# ---------------------------------------------------------------------------
# 4. ember sprite
# ---------------------------------------------------------------------------

def make_ember():
    s = 64
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    d = np.sqrt((X / 0.38) ** 2 + (Y / 0.95) ** 2)  # stretched along Y (motion axis)
    core = np.clip(1 - d * 2.2, 0, 1)
    glow = np.exp(-d * d * 3.5)
    rgb = np.stack([np.ones_like(d), 0.55 + 0.45 * core, 0.15 + 0.8 * core], -1)
    a = np.clip(glow * 1.1, 0, 1) * (d < 1)
    save('ember.png', np.concatenate([rgb, a[..., None]], -1))


# ---------------------------------------------------------------------------
# 5. shockwave ring
# ---------------------------------------------------------------------------

def make_ring():
    s = 512
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    r = np.sqrt(X * X + Y * Y)
    ang = np.arctan2(Y, X)
    rng = np.random.default_rng(11)
    k = np.arange(1, 25)
    ph = rng.random(24) * 6.283
    am = rng.random(24) / k ** 0.9
    jag = sum(a * np.sin(kk * ang + p) for kk, a, p in zip(k * 2, am, ph))
    jag = jag / np.abs(jag).max()
    R = 0.8 + 0.06 * jag
    band = np.clip(1 - np.abs(r - R) / 0.07, 0, 1)
    inner = np.clip((r - (R - 0.35)) / 0.35, 0, 1) * (r < R) * 0.45
    streaks = (np.abs(np.sin(ang * 46 + jag * 3)) ** 30) * np.clip((r - 0.35) / 0.4, 0, 1) * (r < R) * 0.8
    heat = np.clip(band * 1.05 + inner * band.max() * 0 + inner + streaks * 0.6, 0, 1)
    heat *= (r < 0.99)
    img = paint(heat * 0.95 + 0.02 * (heat > 0))
    save('shockwave_ring.png', img)


# ---------------------------------------------------------------------------
# 6. ground cracks
# ---------------------------------------------------------------------------

def make_cracks():
    s = 1024
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    r = np.sqrt(X * X + Y * Y)
    ang = np.arctan2(Y, X)
    # worley cell borders (F2 - F1 would be nicer; F1 ridges are close enough)
    rng = np.random.default_rng(21)
    pts = rng.random((90, 2)) * 2 - 1
    d1 = np.full(X.shape, 9.0)
    d2 = np.full(X.shape, 9.0)
    for px, py in pts:
        d = np.sqrt((X - px) ** 2 + (Y - py) ** 2)
        d2 = np.minimum(d2, np.maximum(d1, d))
        d1 = np.minimum(d1, d)
    cells = np.clip(1 - (d2 - d1) / 0.018, 0, 1)
    # radial cracks shooting out
    radial = np.zeros_like(r)
    for i in range(22):
        a0 = rng.random() * 6.283
        wob = a0 + 0.06 * np.sin(r * 18 + i)
        da = np.abs(np.angle(np.exp(1j * (ang - wob))))
        radial = np.maximum(radial, np.clip(1 - da * r / 0.012, 0, 1) * (r < 0.55 + rng.random() * 0.4))
    fade = np.clip(1 - r / 0.95, 0, 1)
    heat = np.maximum(cells * fade ** 0.7, radial) * fade
    heat = np.maximum(heat, np.clip(1 - r / 0.22, 0, 1) * 0.9)
    rgb = np.stack([np.ones_like(r), 0.35 + 0.6 * heat, 0.05 + 0.35 * heat ** 2], -1)
    save('ground_cracks.png', np.concatenate([rgb, np.clip(heat * 1.3, 0, 1)[..., None]], -1))


# ---------------------------------------------------------------------------
# 7. fire ramp + 8. baseplate stud
# ---------------------------------------------------------------------------

def make_ramp():
    x = 1 - (np.arange(256) + 0.5) / 256  # left = hottest
    img = paint(np.tile(x, (8, 1)), aa=0.004)
    save('fire_ramp.png', img[..., :3], 'RGB')


def make_stud():
    s = 128
    X, Y = np.meshgrid((np.arange(s) + 0.5) / s * 2 - 1, (np.arange(s) + 0.5) / s * 2 - 1)
    r = np.sqrt(X * X + Y * Y)
    base = 0.17 + 0.01 * np.random.default_rng(5).random((s, s))
    # bevel at the tile border
    edge = np.maximum(np.abs(X), np.abs(Y))
    base = base - 0.05 * np.clip((edge - 0.93) / 0.07, 0, 1)
    stud = r < 0.5
    shade = 0.05 * (-(X + Y) / 1.4)  # light from the top-left
    top = 0.23 + shade
    ring = np.clip(1 - np.abs(r - 0.5) / 0.04, 0, 1)
    shadow = np.clip(1 - (r - 0.5) / 0.18, 0, 1) * (r >= 0.5) * np.clip((X + Y) * 0.8 + 0.4, 0, 1)
    v = np.where(stud, top, base - 0.06 * shadow) - 0.05 * ring * (X + Y > 0) + 0.04 * ring * (X + Y <= 0)
    save('baseplate_stud.png', np.stack([v, v, v * 1.05], -1), 'RGB')


if __name__ == '__main__':
    make_noise()
    make_flipbook()
    make_flame_mask()
    make_ember()
    make_ring()
    make_cracks()
    make_ramp()
    make_stud()
