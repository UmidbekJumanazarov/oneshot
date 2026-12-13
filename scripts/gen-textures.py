#!/usr/bin/env python3
"""Procedural, seamless map textures for oneshot (color + normal maps).

Replaces the 64x64 Kenney pixel-art textures with 512x512 tileable
textures that keep each original's overall color, so maps keep their
palette. Everything here is generated from code with fixed seeds, so the
output is ours (no third-party license) and reproducible:

    python3 scripts/gen-textures.py          # writes client/public/textures/hd/

Needs numpy + Pillow. Output per texture:
    <name>.jpg    color (sRGB)
    <name>_n.jpg  normal map, OpenGL convention (green = up)
"""
import os
import sys
import numpy as np
from PIL import Image

N = 512
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'client/public/textures/kenney')
OUT = os.path.join(ROOT, 'client/public/textures/hd')


# ─── Tileable noise ──────────────────────────────────────────────────

def noise(rng, scale, sx=1.0, sy=1.0):
    """Periodic smooth noise in [-1,1]: white noise low-passed in the
    frequency domain (wraps perfectly). scale = feature size in pixels;
    sx/sy stretch features (e.g. sx=8 for horizontal wood grain)."""
    w = rng.standard_normal((N, N))
    f = np.fft.fftfreq(N)
    fy, fx = np.meshgrid(f, f, indexing='ij')
    sig = 1.0 / max(scale, 1e-3)
    g = np.exp(-((fx * sx) ** 2 + (fy * sy) ** 2) / (2 * sig * sig))
    r = np.real(np.fft.ifft2(np.fft.fft2(w) * g))
    r -= r.mean()
    return r / (np.abs(r).max() + 1e-9)


def fbm(rng, base, octaves=5, sx=1.0, sy=1.0, gain=0.5):
    out = np.zeros((N, N))
    amp, sc, tot = 1.0, base, 0.0
    for _ in range(octaves):
        out += amp * noise(rng, sc, sx, sy)
        tot += amp
        amp *= gain
        sc /= 2.0
    return out / tot


def coords():
    y, x = np.mgrid[0:N, 0:N].astype(np.float64)
    return x, y


def warped(rng, amp, scale=24):
    """Pixel coords pushed around by smooth periodic noise, so seams and
    stone edges come out slightly irregular (still tileable)."""
    x, y = coords()
    return x + amp * fbm(rng, scale, 3), y + amp * fbm(rng, scale, 3)


def speckle(rng, amount):
    """Fine high-frequency grain (sand/aggregate look)."""
    return amount * np.clip(rng.standard_normal((N, N)) * 0.5, -1, 1)


def bevel(d, width):
    """0 at a seam, rising smoothly to 1 at `width` pixels from it."""
    t = np.clip(d / width, 0, 1)
    return t * t * (3 - 2 * t)


# ─── Height + color builders ─────────────────────────────────────────

def bricks(rng, rows, cols, mortar=4, jitter=0.12):
    x, y = warped(rng, 2.5, 16)
    bh = N / rows
    bw = N / cols
    row = np.floor(y / bh)
    xo = x + (row % 2) * bw / 2
    col = np.floor(xo / bw) % cols
    fx = xo % bw
    fy = y % bh
    d = np.minimum(np.minimum(fx, bw - fx), np.minimum(fy, bh - fy))
    h = bevel(d - mortar / 2, 3.0)
    ids = (row * cols + col).astype(int)
    tone = rng.uniform(-jitter, jitter, rows * cols + cols)[ids]
    mask = (d > mortar / 2).astype(float)
    return h, tone, mask


def tiles(rng, n, grout=3, jitter=0.05):
    x, y = warped(rng, 0.8, 30)
    s = N / n
    fx, fy = x % s, y % s
    d = np.minimum(np.minimum(fx, s - fx), np.minimum(fy, s - fy))
    ids = (np.floor(y / s) * n + np.floor(x / s)).astype(int)
    tone = rng.uniform(-jitter, jitter, n * n)[ids]
    mask = (d > grout / 2).astype(float)
    return bevel(d - grout / 2, 2.5), tone, mask


def voronoi(rng, cells, gap=4, jitter=0.12):
    """Irregular stones: periodic jittered-grid Voronoi. Returns height,
    per-cell tone, and stone mask (gaps between stones are 0)."""
    x, y = warped(rng, 7.0, 20)
    s = N / cells
    pts = []
    for j in range(cells):
        for i in range(cells):
            pts.append(((i + rng.uniform(0.15, 0.85)) * s, (j + rng.uniform(0.15, 0.85)) * s))
    pts = np.array(pts)
    d1 = np.full((N, N), 1e9)
    d2 = np.full((N, N), 1e9)
    idx = np.zeros((N, N), dtype=int)
    for k, (px, py) in enumerate(pts):
        for ox in (-N, 0, N):
            for oy in (-N, 0, N):
                dd = np.hypot(x - (px + ox), y - (py + oy))
                closer = dd < d1
                d2 = np.where(closer, d1, np.minimum(d2, dd))
                idx = np.where(closer, k, idx)
                d1 = np.where(closer, dd, d1)
    edge = (d2 - d1) / 2  # distance to the cell border
    tone = rng.uniform(-jitter, jitter, len(pts))[idx]
    dome = 1 - np.clip(d1 / (s * 0.9), 0, 1) ** 2
    h = bevel(edge - gap / 2, s * 0.18) * (0.75 + 0.25 * dome)
    mask = (edge > gap / 2).astype(float)
    return h, tone, mask


def planks(rng, count, vertical=False, gap=3, jitter=0.1):
    x, y = coords()
    if vertical:
        x, y = y, x
    s = N / count
    row = np.floor(y / s)
    fy = y % s
    # stagger end joints per plank
    ends = rng.uniform(0, N, count)
    seg_len = N / 2
    fx = (x + ends[row.astype(int)]) % seg_len
    d = np.minimum(np.minimum(fy, s - fy), np.minimum(fx, seg_len - fx))
    seg = np.floor((x + ends[row.astype(int)]) / seg_len) % 2
    ids = (row * 2 + seg).astype(int)
    tone = rng.uniform(-jitter, jitter, count * 2 + 2)[ids]
    mask = (d > gap / 2).astype(float)
    h = bevel(d - gap / 2, 2.5)
    return h, tone, mask, row.astype(int)


def wood_grain(rng, vertical=False, rows=None):
    sx, sy = (1.0, 14.0) if vertical else (14.0, 1.0)
    g = fbm(rng, 10, 4, sx, sy)
    rings = np.sin(g * 18.0) * 0.5 + 0.5
    return 0.6 * g + 0.4 * (rings - 0.5)


# ─── Finishing ───────────────────────────────────────────────────────

def normal_map(h, strength):
    """Height (0..1) → tangent-space normal, OpenGL (Y up). Image row 0
    is the top, so +Y (up) is toward smaller row index."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * 0.5 * strength
    n = np.stack([-dx, -dy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8)


def ao_from_height(h, k=6):
    """Cheap cavity shading: darken where the surface is below its local
    average (mortar lines, cracks)."""
    blur = h.copy()
    for _ in range(k):
        blur = (blur + np.roll(blur, 1, 0) + np.roll(blur, -1, 0) + np.roll(blur, 1, 1) + np.roll(blur, -1, 1)) / 5
    return np.clip(1 - (blur - h) * 1.6, 0.55, 1)


def colorize(lum, base_rgb, target_mean, sat=1.0):
    """Scale a luminance field (≈1 average) by a base color, then match the
    original texture's average color so the map palette stays the same."""
    rgb = lum[..., None] * np.array(base_rgb)[None, None, :]
    gray = rgb.mean(-1, keepdims=True)
    rgb = gray + (rgb - gray) * sat
    m = rgb.reshape(-1, 3).mean(0)
    rgb *= (np.array(target_mean) / 255.0) / np.maximum(m, 1e-4)
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8)


def kenney_mean(name):
    p = os.path.join(SRC, name + '.png')
    im = Image.open(p).convert('RGBA')
    a = np.asarray(im).astype(np.float64)
    opaque = a[..., 3] >= 128
    return a[..., :3][opaque].mean(0)


def save(name, rgb, h, strength):
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray(rgb).save(os.path.join(OUT, name + '.jpg'), quality=82, optimize=True, progressive=True)
    Image.fromarray(normal_map(h, strength)).save(os.path.join(OUT, name + '_n.jpg'), quality=88, optimize=True)


# ─── Materials ───────────────────────────────────────────────────────

def make_bricks(name, seed, rows, cols, base):
    rng = np.random.default_rng(seed)
    h, tone, mask = bricks(rng, rows, cols)
    grit = fbm(rng, 6, 4)
    cracks = np.clip(np.abs(fbm(rng, 40, 3)) * 8 - 7.2, 0, 1)
    h = h * (0.92 + 0.08 * grit) - 0.15 * cracks * mask
    mortar_l = 0.8 + 0.12 * grit
    brick_l = 1.0 + tone + 0.16 * grit + 0.08 * fbm(rng, 30, 3) + speckle(rng, 0.05)
    lum = np.where(mask > 0, brick_l, mortar_l + speckle(rng, 0.06)) * ao_from_height(h)
    save(name, colorize(lum, base, kenney_mean(name), 0.9), h, 5.0)


def make_tiles(name, seed, n, base, grout_l=0.7):
    rng = np.random.default_rng(seed)
    h, tone, mask = tiles(rng, n)
    grit = fbm(rng, 5, 4)
    stain = fbm(rng, 80, 3)
    lum = np.where(mask > 0, 1.0 + tone + 0.05 * grit + 0.08 * stain + speckle(rng, 0.035), grout_l + 0.06 * grit)
    lum *= ao_from_height(h)
    save(name, colorize(lum, base, kenney_mean(name), 0.95), h + 0.04 * grit * mask, 4.0)


def make_stones(name, seed, cells, base, gap=5):
    rng = np.random.default_rng(seed)
    h, tone, mask = voronoi(rng, cells, gap=gap)
    grit = fbm(rng, 5, 5)
    h = h + 0.12 * grit * mask
    lum = np.where(mask > 0, 1.0 + tone * 1.6 + 0.22 * grit + speckle(rng, 0.06), 0.55 + 0.1 * grit) * ao_from_height(h)
    save(name, colorize(lum, base, kenney_mean(name), 0.85), h, 6.0)


def make_planks(name, seed, count, base, vertical=False, worn=0.0):
    rng = np.random.default_rng(seed)
    h, tone, mask, row = planks(rng, count, vertical)
    grain = wood_grain(rng, vertical)
    dirt = fbm(rng, 60, 3)
    damage = np.clip(fbm(rng, 25, 4) * 5 - (4.4 - worn * 3), 0, 1) if worn > 0 else 0
    h = h * (0.95 + 0.05 * grain) - 0.25 * damage
    lum = np.where(mask > 0, 1.0 + tone * 1.4 + 0.38 * grain + 0.1 * dirt - 0.3 * damage, 0.3)
    lum *= ao_from_height(h)
    save(name, colorize(lum, base, kenney_mean(name), 1.0), h, 4.0)


def make_crate(name, seed, base, brace=None):
    """Wooden crate face: planks inside a frame of boards, optional diagonal
    brace ('single' or 'cross')."""
    rng = np.random.default_rng(seed)
    x, y = coords()
    hp, tone, mask, _ = planks(rng, 4, vertical=True, gap=4)
    grain_v = wood_grain(rng, True)
    grain_h = wood_grain(rng, False)
    b = N * 0.11  # frame board width
    fx = np.minimum(x, N - x)
    fy = np.minimum(y, N - y)
    in_frame = (fx < b) | (fy < b)
    # frame boards: vertical on the sides, horizontal top/bottom
    frame_h = bevel(np.minimum(np.abs(np.minimum(fx, fy) - b / 2) * -1 + b / 2, 99), 4)
    lum = np.where(mask > 0, 0.92 + tone * 1.4 + 0.38 * grain_v, 0.3)
    h = hp * 0.6
    side = fx < fy
    frame_l = 1.12 + 0.35 * np.where(side, grain_v, grain_h)
    lum = np.where(in_frame, frame_l, lum)
    h = np.where(in_frame, 0.7 + 0.3 * frame_h, h)
    if brace:
        diag_sets = [(x - y)] if brace == 'single' else [(x - y), (x + y - N)]
        for dd in diag_sets:
            dist = np.abs(dd) / np.sqrt(2)
            on = (dist < b * 0.55) & ~in_frame
            lum = np.where(on, 1.08 + 0.2 * grain_h, lum)
            h = np.where(on, 0.65 + 0.35 * bevel(b * 0.55 - dist, 4), h)
    # nails at frame corners
    for cx in (b / 2, N - b / 2):
        for cy in (b / 2, N - b / 2):
            r = np.hypot(x - cx, y - cy)
            lum = np.where(r < 5, 0.45, lum)
            h = np.where(r < 5, h + 0.1 * (1 - r / 5), h)
    lum *= ao_from_height(h, 4)
    save(name, colorize(lum, base, kenney_mean(name), 1.0), h, 4.0)


SAND = (1.0, 0.86, 0.7)
GREY = (0.85, 0.88, 0.95)
WOOD = (1.0, 0.72, 0.5)
BLUE = (0.8, 0.88, 1.05)

JOBS = [
    # walls
    lambda: make_bricks('wall_brick_sand_center', 11, 8, 4, SAND),
    lambda: make_bricks('wall_brick_stone_center', 12, 8, 4, GREY),
    lambda: make_bricks('wall_brick_small_sand', 13, 12, 6, SAND),
    lambda: make_bricks('wall_brick_small_stone', 14, 12, 6, GREY),
    lambda: make_stones('wall_stone', 21, 5, GREY),
    lambda: make_stones('wall_stone_depth', 22, 5, GREY),
    lambda: make_stones('wall_rock', 23, 4, (1.0, 0.8, 0.68), gap=7),
    lambda: make_planks('wall_timber', 31, 5, SAND, vertical=True),
    # floors
    lambda: make_stones('floor_stone', 41, 6, GREY, gap=4),
    lambda: make_stones('floor_stone_pattern', 42, 6, GREY, gap=4),
    lambda: make_tiles('floor_tiles_blue_large', 51, 2, BLUE),
    lambda: make_tiles('floor_tiles_sand_large', 52, 2, SAND),
    lambda: make_tiles('floor_tiles_tan_large', 53, 2, SAND),
    lambda: make_planks('floor_wood_planks', 61, 6, WOOD),
    lambda: make_planks('floor_wood_planks_damaged', 62, 6, WOOD, worn=0.6),
    # crates
    lambda: make_crate('timber_square_frame', 71, WOOD),
    lambda: make_crate('timber_square_planks', 72, WOOD),
    lambda: make_crate('timber_square_planks_cross', 73, WOOD, brace='cross'),
    lambda: make_crate('timber_square_planks_boarded', 74, WOOD, brace='single'),
]

if __name__ == '__main__':
    only = set(sys.argv[1:])
    for job in JOBS:
        job()
    print('wrote', OUT)
