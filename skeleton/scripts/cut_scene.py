#!/usr/bin/env python3
"""Cut a master scene image into transparent layers using a flat-colour mask.

Inputs
  --master  the master scene image (the real artwork)
  --mask    a flat-colour version of the same composition: one solid colour per
            object (made with flux-gen --ref, see .kiro/skills/make-art)
  --spec    JSON describing which colour is which piece (see skeleton/assets/village-layers/village-spec.json)
  --out     output directory
  --variant NAME=PATH (optional, repeatable) the same scene relit, e.g. at
            night. Cut with the master's masks so every lighting shares one
            geometry and one scene.json.

Outputs (in --out)
  base.png                 master with the movable pieces painted out
  <piece>.png              RGBA cut-out with soft edges, cropped to its box
  <piece>-lit.png          (pieces with "lit": true) same box, glowing
  base.NAME.png, <piece>.NAME.png, <piece>-lit.NAME.png   per variant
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


def classify(mask: np.ndarray, colours: dict[str, tuple[int, int, int]],
             min_sat: float = 0.45, min_value: float = 0.3, max_hue_dist: float = 25.0) -> dict[str, np.ndarray]:
    """Label each mask pixel with a palette colour.

    Image models do not paint perfectly flat colours in edit mode: the regions
    come back shaded. So saturated pixels are matched by hue alone, and
    unsaturated pixels by brightness (black / grey / white). This keeps shaded
    regions whole where nearest-RGB matching would split them. Heavily shaded
    masks need lower min_sat / min_value and a wider max_hue_dist (set them in
    the spec's "maskTolerance").
    """
    names = list(colours)
    pal = np.array([colours[n] for n in names], dtype=np.uint8)[None]
    ph, ps, pv = (x[0] for x in _hsv(pal))
    chroma_idx = [i for i in range(len(names)) if ps[i] > 0.5]
    achrom_idx = [i for i in range(len(names)) if ps[i] <= 0.5]

    h, s, v = _hsv(mask)
    labels = np.full(mask.shape[:2], -1, dtype=np.int32)
    chromatic = (s > min_sat) & (v > min_value)
    if chroma_idx:
        hd = np.stack([np.minimum(abs(h - ph[i]), 360 - abs(h - ph[i])) for i in chroma_idx])
        best = hd.argmin(axis=0)
        close = hd.min(axis=0) < max_hue_dist
        sel = chromatic & close
        labels[sel] = np.array(chroma_idx)[best[sel]]
    if achrom_idx:
        vd = np.stack([abs(v - pv[i]) for i in achrom_idx])
        sel = labels < 0
        labels[sel] = np.array(achrom_idx)[vd.argmin(axis=0)[sel]]

    return {n: ndi.binary_opening(labels == i, iterations=2) for i, n in enumerate(names)}


def components(binary: np.ndarray, min_area: int, merge_gap: int = 0) -> list[np.ndarray]:
    """Connected pieces of one colour class.

    merge_gap > 0 joins fragments closer than that many pixels into one piece
    and closes the gaps between them (masks often split a building into
    roof, body and posts). Pieces of the same class further apart than the
    gap stay separate.
    """
    if merge_gap > 0:
        joined = ndi.binary_closing(binary, iterations=merge_gap) | binary
        lab, n = ndi.label(joined)
    else:
        lab, n = ndi.label(binary)
    comps = []
    for i in range(1, n + 1):
        c = lab == i
        if (c & binary).sum() >= min_area:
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


def make_lit(cut_rgb: np.ndarray, alpha: np.ndarray, glow_rgb: tuple[int, int, int],
             radius: float = 9.0, gain: float = 1.5, tint: float = 0.35) -> np.ndarray:
    """Same box and shape, glowing: brightened surface plus a soft halo inside the box."""
    rgb = cut_rgb.astype(np.float32)
    inner = alpha[..., None]
    rgb = rgb * gain + np.array(glow_rgb, dtype=np.float32) * tint * inner
    halo = np.clip(ndi.gaussian_filter((alpha > 0.5).astype(np.float32), radius) * 1.4, 0, 1) * 0.75
    out_alpha = np.maximum(alpha, halo)
    glow = np.array(glow_rgb, dtype=np.float32)
    w = np.clip(alpha, 0, 1)[..., None]
    rgb = rgb * w + glow * (1 - w)
    return np.dstack([np.clip(rgb, 0, 255), out_alpha * 255]).astype(np.uint8)


def pct(v: float, total: int) -> float:
    return round(100.0 * v / total, 4)


def global_shift(ref_grad: np.ndarray, img_grad: np.ndarray) -> tuple[int, int, float]:
    """Phase correlation: the (dx, dy) that moves img onto ref, plus a 0..1 match score."""
    a = ref_grad - ref_grad.mean()
    b = img_grad - img_grad.mean()
    fa, fb = np.fft.fft2(a), np.fft.fft2(b)
    r = fa * np.conj(fb)
    corr = np.fft.ifft2(r / np.maximum(np.abs(r), 1e-9)).real
    dy, dx = np.unravel_index(int(corr.argmax()), corr.shape)
    h, w = corr.shape
    dy = dy - h if dy > h // 2 else dy
    dx = dx - w if dx > w // 2 else dx
    moved = shift_image(img_grad[..., None], int(dx), int(dy))[..., 0]
    score = float(np.corrcoef(a.ravel(), (moved - moved.mean()).ravel())[0, 1])
    return int(dx), int(dy), score


def shift_image(img: np.ndarray, dx: int, dy: int) -> np.ndarray:
    """Translate by (dx, dy), repeating edge pixels (scenes sit on a plain background)."""
    h, w = img.shape[:2]
    pad = ((abs(dy), abs(dy)), (abs(dx), abs(dx))) + ((0, 0),) * (img.ndim - 2)
    big = np.pad(img, pad, mode="edge")
    y0, x0 = abs(dy) - dy, abs(dx) - dx
    return big[y0:y0 + h, x0:x0 + w]


def parse_variant(text: str) -> tuple[str, Path]:
    name, sep, path = text.partition("=")
    if not sep or not name.isidentifier():
        raise argparse.ArgumentTypeError("use NAME=PATH, e.g. night=assets/village-night/image.png")
    return name, Path(path)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--master", required=True, type=Path)
    ap.add_argument("--mask", required=True, type=Path)
    ap.add_argument("--spec", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--master-name", default=None,
                    help="name of the master's lighting (e.g. dusk), recorded in scene.json")
    ap.add_argument("--variant", action="append", default=[], type=parse_variant,
                    help="NAME=PATH: the same scene relit; cut with the master's masks (repeatable)")
    args = ap.parse_args()

    spec = json.loads(args.spec.read_text())
    master = load_rgb(args.master)
    H, W = master.shape[:2]
    mask = load_rgb(args.mask, (W, H), Image.NEAREST)
    min_area = max(40, int(W * H * spec.get("minAreaFraction", 0.0003)))
    tol = spec.get("maskTolerance", {})
    problems: list[str] = []

    colours = {k: tuple(v) for k, v in spec["ignore"].items()}
    for p in spec["pieces"]:
        colours[p["id"]] = tuple(p["colour"])
    classes = classify(mask, colours, float(tol.get("minSat", 0.45)),
                       float(tol.get("minValue", 0.3)), float(tol.get("maxHueDist", 25)))
    grad = gradient_magnitude(master)

    # Relit variants share the master's geometry. Undo any whole-image drift
    # from the edit model so the master's cuts land on the same objects.
    variants: dict[str, np.ndarray] = {}
    variant_grads: dict[str, np.ndarray] = {}
    for vname, vpath in args.variant:
        img = load_rgb(vpath, (W, H))
        vg = gradient_magnitude(img)
        dx, dy, score = global_shift(grad, vg)
        print(f"variant {vname}: global shift ({dx},{dy}), edge match {score:.2f}")
        if abs(dx) > 40 or abs(dy) > 40 or score < 0.5:
            problems.append(f"variant {vname}: geometry does not match the master "
                            f"(shift {dx},{dy}, match {score:.2f}); regenerate it")
        if dx or dy:
            img = shift_image(img, dx, dy)
            vg = gradient_magnitude(img)
        variants[vname] = img
        variant_grads[vname] = vg

    args.out.mkdir(parents=True, exist_ok=True)
    placed: list[dict] = []
    hole = np.zeros((H, W), dtype=bool)
    glow_default = tuple(spec.get("glow", [255, 214, 150]))

    def write_piece(img: np.ndarray, a: np.ndarray, box: tuple[int, int, int, int], p: dict,
                    stem: str, suffix: str) -> dict:
        x0, y0, x1, y1 = box
        rgb = img[y0:y1, x0:x1]
        gain = float(p.get("alphaScale", 1.0))
        rgba = np.dstack([rgb, np.clip(a * gain, 0, 1) * 255]).astype(np.uint8)
        files = {"file": f"{stem}{suffix}.png"}
        Image.fromarray(rgba, "RGBA").save(args.out / files["file"], optimize=True)
        if p.get("lit"):
            glow = tuple(p.get("glow", glow_default))
            lit = make_lit(rgb, a, glow, float(p.get("glowRadius", 9)),
                           float(p.get("litGain", 1.5)), float(p.get("litTint", 0.35)))
            files["litFile"] = f"{stem}-lit{suffix}.png"
            Image.fromarray(lit, "RGBA").save(args.out / files["litFile"], optimize=True)
        return files

    def piece_region(p: dict) -> np.ndarray:
        """The mask pixels of one piece (before splitting into components)."""
        if not (p.get("tolerance") or p.get("altColours")):
            return classes[p["id"]]
        # Classified on its own, against black/grey/white only, so it can use
        # looser thresholds (e.g. pale lantern glass) without disturbing the
        # other pieces. altColours: other colours the mask used for it.
        t = {**tol, **p.get("tolerance", {})}
        own = {"_k": (0, 0, 0), "_g": (128, 128, 128), "_w": (255, 255, 255), p["id"]: tuple(p["colour"])}
        for i, alt in enumerate(p.get("altColours", [])):
            own[f"{p['id']}#{i}"] = tuple(alt)
        cls = classify(mask, own, float(t.get("minSat", 0.45)), float(t.get("minValue", 0.3)),
                       float(t.get("maxHueDist", 25)))
        out = np.zeros((H, W), dtype=bool)
        for k, b in cls.items():
            if k == p["id"] or k.startswith(p["id"] + "#"):
                out |= b
        return out

    by_id = {p["id"]: p for p in spec["pieces"]}

    for p in spec["pieces"]:
        region = piece_region(p)
        for other in p.get("exclude", []):
            # Drop anything inside (or touching) another piece, e.g. lamp-like
            # details on a landmark that the mask painted in the lantern colour.
            o = by_id[other]
            for oc in components(piece_region(o), min_area, int(o.get("mergeGap", 0))):
                region &= ~ndi.binary_dilation(oc, iterations=int(p.get("excludeGrow", 6)))
        comps = components(region, int(p.get("minArea", min_area)), int(p.get("mergeGap", 0)))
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
            box = (int(x0), int(y0), int(x1), int(y1))
            a = alpha[y0:y1, x0:x1]

            entry = {
                "id": name,
                "role": p["role"],
                "z": p["z"],
                **write_piece(master, a, box, p, name, ""),
                "x": pct(x0, W), "y": pct(y0, H),
                "w": pct(x1 - x0, W), "h": pct(y1 - y0, H),
                "centreX": pct((x0 + x1) / 2, W), "centreY": pct((y0 + y1) / 2, H),
                "px": {"x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0)},
            }
            if variants:
                entry["variants"] = {}
            for vname, vimg in variants.items():
                vdx, vdy, v0, v1 = best_shift(comp, variant_grads[vname])
                if (vdx or vdy) and v1 > v0 * 1.1:
                    print(f"note: {name} in {vname}: outline fits best {vdx},{vdy} px away "
                          f"(edge score {v0:.1f} -> {v1:.1f})")
                    if max(abs(vdx), abs(vdy)) > 6:
                        problems.append(f"{name}: drifts {vdx},{vdy} px in variant {vname}")
                entry["variants"][vname] = write_piece(vimg, a, box, p, name, f".{vname}")
            if p.get("removeFromBase"):
                hole |= ndi.binary_dilation(comp, iterations=int(feather * 2) + 2)
            placed.append(entry)

    base = inpaint(master, hole) if hole.any() else master
    Image.fromarray(base).save(args.out / "base.png", optimize=True)
    base_entry: dict = {"file": "base.png", "x": 0, "y": 0, "w": 100, "h": 100, "z": 0}
    if variants:
        base_entry["variants"] = {}
    for vname, vimg in variants.items():
        vbase = inpaint(vimg, hole) if hole.any() else vimg
        Image.fromarray(vbase).save(args.out / f"base.{vname}.png", optimize=True)
        base_entry["variants"][vname] = {"file": f"base.{vname}.png"}

    placed.sort(key=lambda e: (e["z"], e["id"]))
    doc: dict = {
        "scene": spec["name"],
        "aspect": round(W / H, 6),
        "master": {"w": W, "h": H},
        "units": "percent of master image; x,y = top-left of the piece",
    }
    if args.master_name or variants:
        doc["lighting"] = {"default": args.master_name or "master",
                           "variants": [args.master_name or "master", *variants]}
    doc["base"] = base_entry
    doc["pieces"] = placed
    (args.out / "scene.json").write_text(json.dumps(doc, indent=2) + "\n")

    print(f"wrote {len(placed)} pieces + base to {args.out}"
          + (f" (variants: {', '.join(variants)})" if variants else ""))
    for e in placed:
        print(f"  {e['id']:<16} x={e['x']:7.3f}% y={e['y']:7.3f}% w={e['w']:7.3f}% h={e['h']:7.3f}%")
    if problems:
        print("PROBLEMS:", *problems, sep="\n  ", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
