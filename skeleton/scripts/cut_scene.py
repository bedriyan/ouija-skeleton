#!/usr/bin/env python3
"""Cut a master scene image into transparent layers using a flat-colour mask.

Inputs
  --master  the master scene image (the real artwork)
  --mask    a flat-colour version of the same composition: one solid colour per
            object (made with flux-gen --ref, see .kiro/skills/make-art)
  --spec    JSON describing which colour is which piece (see seance-spec.json)
  --out     output directory

Outputs (in --out)
  base.png                 master with the movable pieces painted out
  <piece>.png              RGBA cut-out with soft edges, cropped to its box
  <piece>-lit.png          (pieces with "lit": true) same box, glowing
  scene.json               where every piece sits, as percentages of the master

Everything is deterministic: same inputs give the same files. Only needs
Pillow, numpy and scipy.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

MAX_ALIGN_SHIFT = 14  # px; larger drift between master and mask is only reported


def load_rgb(path: Path, size: tuple[int, int] | None = None, resample=Image.LANCZOS) -> np.ndarray:
    img = Image.open(path).convert("RGB")
    if size is not None and img.size != size:
        img = img.resize(size, resample)
    return np.asarray(img)


def _hsv(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    a = rgb.astype(np.float32) / 255.0
    mx, mn = a.max(axis=-1), a.min(axis=-1)
    d = mx - mn
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    h = np.zeros_like(mx)
    nz = d > 1e-6
    rm = nz & (mx == r)
    gm = nz & (mx == g) & ~rm
    bm = nz & ~rm & ~gm
    h[rm] = ((g - b)[rm] / d[rm]) % 6
    h[gm] = (b - r)[gm] / d[gm] + 2
    h[bm] = (r - g)[bm] / d[bm] + 4
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return h * 60.0, s, mx


def classify(mask: np.ndarray, colours: dict[str, tuple[int, int, int]]) -> dict[str, np.ndarray]:
    """Label each mask pixel with a palette colour.

    Image models do not paint perfectly flat colours in edit mode: the regions
    come back shaded. So saturated pixels are matched by hue alone, and
    unsaturated pixels by brightness (black / grey / white). This keeps shaded
    regions whole where nearest-RGB matching would split them.
    """
    names = list(colours)
    pal = np.array([colours[n] for n in names], dtype=np.uint8)[None]
    ph, ps, pv = (x[0] for x in _hsv(pal))
    chroma_idx = [i for i in range(len(names)) if ps[i] > 0.5]
    achrom_idx = [i for i in range(len(names)) if ps[i] <= 0.5]

    h, s, v = _hsv(mask)
    labels = np.full(mask.shape[:2], -1, dtype=np.int32)
    chromatic = (s > 0.45) & (v > 0.3)
    if chroma_idx:
        hd = np.stack([np.minimum(abs(h - ph[i]), 360 - abs(h - ph[i])) for i in chroma_idx])
        best = hd.argmin(axis=0)
        close = hd.min(axis=0) < 25
        sel = chromatic & close
        labels[sel] = np.array(chroma_idx)[best[sel]]
    if achrom_idx:
        vd = np.stack([abs(v - pv[i]) for i in achrom_idx])
        sel = labels < 0
        labels[sel] = np.array(achrom_idx)[vd.argmin(axis=0)[sel]]

    return {n: ndi.binary_opening(labels == i, iterations=2) for i, n in enumerate(names)}


def components(binary: np.ndarray, min_area: int) -> list[np.ndarray]:
    lab, n = ndi.label(binary)
    comps = []
    for i in range(1, n + 1):
        c = lab == i
        if c.sum() >= min_area:
            comps.append(ndi.binary_fill_holes(c))
    return comps


def gradient_magnitude(rgb: np.ndarray) -> np.ndarray:
    g = rgb.astype(np.float32).mean(axis=2)
    g = ndi.gaussian_filter(g, 1.0)
    return np.hypot(ndi.sobel(g, axis=0), ndi.sobel(g, axis=1))


def best_shift(comp: np.ndarray, grad: np.ndarray) -> tuple[int, int, float, float]:
    """Find the (dx, dy) that puts the mask outline on the strongest master edges."""
    edge = comp & ~ndi.binary_erosion(comp)
    ys, xs = np.nonzero(edge)
    h, w = grad.shape
    base = None
    best = (0, 0, -1.0)
    for dy in range(-MAX_ALIGN_SHIFT, MAX_ALIGN_SHIFT + 1):
        for dx in range(-MAX_ALIGN_SHIFT, MAX_ALIGN_SHIFT + 1):
            yy = np.clip(ys + dy, 0, h - 1)
            xx = np.clip(xs + dx, 0, w - 1)
            score = float(grad[yy, xx].mean())
            if dx == 0 and dy == 0:
                base = score
            if score > best[2]:
                best = (dx, dy, score)
    return best[0], best[1], float(base), best[2]


def shift_mask(comp: np.ndarray, dx: int, dy: int) -> np.ndarray:
    out = np.zeros_like(comp)
    h, w = comp.shape
    ys, xs = np.nonzero(comp)
    ys, xs = ys + dy, xs + dx
    keep = (ys >= 0) & (ys < h) & (xs >= 0) & (xs < w)
    out[ys[keep], xs[keep]] = True
    return ndi.binary_closing(out, iterations=1)


def soft_alpha(comp: np.ndarray, feather: float) -> np.ndarray:
    eroded = ndi.binary_erosion(comp, iterations=1) if feather < 4 else comp
    return np.clip(ndi.gaussian_filter(eroded.astype(np.float32), feather), 0.0, 1.0)


def inpaint(rgb: np.ndarray, hole: np.ndarray) -> np.ndarray:
    """Fill the hole from its surroundings (coarse-to-fine blurred fill), plus grain."""
    img = rgb.astype(np.float32)
    known = (~hole).astype(np.float32)
    result = img.copy()
    filled = known > 0
    for sigma in (40, 20, 10, 5, 2.5):
        num = ndi.gaussian_filter(result * filled[..., None], (sigma, sigma, 0))
        den = ndi.gaussian_filter(filled.astype(np.float32), sigma)
        est = num / np.maximum(den[..., None], 1e-4)
        take = (~filled) & (den > 0.02)
        result[take] = est[take]
        filled = filled | take
    rng = np.random.default_rng(1)
    grain = rng.normal(0, 2.0, size=result.shape[:2])[..., None]
    result = np.where(hole[..., None], result + grain, result)
    return np.clip(result, 0, 255).astype(np.uint8)


def make_lit(cut_rgb: np.ndarray, alpha: np.ndarray, glow_rgb: tuple[int, int, int]) -> np.ndarray:
    """Same box and shape, glowing: brightened surface plus a soft halo inside the box."""
    rgb = cut_rgb.astype(np.float32)
    inner = alpha[..., None]
    rgb = rgb * 1.5 + np.array(glow_rgb, dtype=np.float32) * 0.35 * inner
    halo = np.clip(ndi.gaussian_filter((alpha > 0.5).astype(np.float32), 9) * 1.4, 0, 1) * 0.75
    out_alpha = np.maximum(alpha, halo)
    glow = np.array(glow_rgb, dtype=np.float32)
    w = np.clip(alpha, 0, 1)[..., None]
    rgb = rgb * w + glow * (1 - w)
    return np.dstack([np.clip(rgb, 0, 255), out_alpha * 255]).astype(np.uint8)


def pct(v: float, total: int) -> float:
    return round(100.0 * v / total, 4)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--master", required=True, type=Path)
    ap.add_argument("--mask", required=True, type=Path)
    ap.add_argument("--spec", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args()

    spec = json.loads(args.spec.read_text())
    master = load_rgb(args.master)
    H, W = master.shape[:2]
    mask = load_rgb(args.mask, (W, H), Image.NEAREST)
    min_area = max(40, int(W * H * spec.get("minAreaFraction", 0.0003)))

    colours = {k: tuple(v) for k, v in spec["ignore"].items()}
    for p in spec["pieces"]:
        colours[p["id"]] = tuple(p["colour"])
    classes = classify(mask, colours)
    grad = gradient_magnitude(master)

    args.out.mkdir(parents=True, exist_ok=True)
    problems: list[str] = []
    placed: list[dict] = []
    hole = np.zeros((H, W), dtype=bool)

    for p in spec["pieces"]:
        comps = components(classes[p["id"]], min_area)
        expected = p.get("count", 1)
        if len(comps) < expected:
            problems.append(f"{p['id']}: found {len(comps)} piece(s), expected {expected}")
        if not comps:
            continue
        if len(comps) > expected:
            comps.sort(key=lambda c: -int(c.sum()))
            comps = comps[:expected]
            print(f"note: {p['id']}: kept the {expected} largest of more components")
        comps.sort(key=lambda c: int(np.nonzero(c)[1].mean()))  # left to right

        for idx, comp in enumerate(comps, start=1):
            name = p["id"] if expected == 1 else f"{p['id']}-{idx}"
            dx, dy, s0, s1 = best_shift(comp, grad)
            if (dx or dy) and s1 > s0 * 1.1:
                print(f"align {name}: shift ({dx},{dy}) edge score {s0:.1f} -> {s1:.1f}")
                comp = shift_mask(comp, dx, dy)
            elif s0 < 3.0:
                print(f"note: {name}: outline sits on weak edges in the master (score {s0:.1f}); soft cut")

            feather = float(p.get("feather", 1.5))
            grow = p.get("growBright")
            if grow:
                # Pull in bright master pixels near the piece (candle flames the
                # mask colour missed), but only those connected to the piece.
                near = ndi.binary_dilation(comp, iterations=int(grow["px"]))
                bright = master.max(axis=2) >= int(grow["minValue"])
                cand = (bright & near) | comp
                lab, _ = ndi.label(ndi.binary_closing(cand, iterations=2))
                keep = np.unique(lab[comp])
                comp = np.isin(lab, keep[keep > 0]) | comp
                comp = ndi.binary_fill_holes(comp)
            pad = int(p.get("pad", int(feather * 3) + 2))
            alpha = soft_alpha(comp, feather)
            ys, xs = np.nonzero(alpha > 0.004)
            x0, x1 = max(0, xs.min() - pad), min(W, xs.max() + 1 + pad)
            y0, y1 = max(0, ys.min() - pad), min(H, ys.max() + 1 + pad)
            a = alpha[y0:y1, x0:x1]
            rgb = master[y0:y1, x0:x1]
            gain = float(p.get("alphaScale", 1.0))
            rgba = np.dstack([rgb, np.clip(a * gain, 0, 1) * 255]).astype(np.uint8)
            Image.fromarray(rgba, "RGBA").save(args.out / f"{name}.png", optimize=True)

            entry = {
                "id": name,
                "role": p["role"],
                "z": p["z"],
                "file": f"{name}.png",
                "x": pct(x0, W), "y": pct(y0, H),
                "w": pct(x1 - x0, W), "h": pct(y1 - y0, H),
                "centreX": pct((x0 + x1) / 2, W), "centreY": pct((y0 + y1) / 2, H),
                "px": {"x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0)},
            }
            if p.get("lit"):
                lit = make_lit(rgb, a, tuple(spec.get("glow", [255, 214, 150])))
                Image.fromarray(lit, "RGBA").save(args.out / f"{name}-lit.png", optimize=True)
                entry["litFile"] = f"{name}-lit.png"
            if p.get("removeFromBase"):
                hole |= ndi.binary_dilation(comp, iterations=int(feather * 2) + 2)
            placed.append(entry)

    base = inpaint(master, hole) if hole.any() else master
    Image.fromarray(base).save(args.out / "base.png", optimize=True)

    placed.sort(key=lambda e: e["z"])
    doc = {
        "scene": spec["name"],
        "aspect": round(W / H, 6),
        "master": {"w": W, "h": H},
        "units": "percent of master image; x,y = top-left of the piece",
        "base": {"file": "base.png", "x": 0, "y": 0, "w": 100, "h": 100, "z": 0},
        "pieces": placed,
    }
    (args.out / "scene.json").write_text(json.dumps(doc, indent=2) + "\n")

    print(f"wrote {len(placed)} pieces + base to {args.out}")
    for e in placed:
        print(f"  {e['id']:<14} x={e['x']:7.3f}% y={e['y']:7.3f}% w={e['w']:7.3f}% h={e['h']:7.3f}%")
    if problems:
        print("PROBLEMS:", *problems, sep="\n  ", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
