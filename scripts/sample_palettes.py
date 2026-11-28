"""Phase 0 palette sampler for Nocturne.

Derives the background palette roles (deep / base / mid / glow) of every
style from the reference screenshots, plus a few text and UI tokens.

Method
------
* Split each region into non-overlapping 9x9 pixel patches and average them.
  Film grain is zero-mean noise, so the patch means cancel it.
* Reject patches that hold lyrics, icons or UI: high lightness variance
  (glyph edges) or near-white neutral fills (tape labels, badges).
* Rank the remaining patches by perceptual lightness (CIE L*):
    deep = darkest 1 %         base = 40th-60th percentile
    mid  = 75th-95th pct., within 40 deg of the base hue
    glow = top 0.5 % by (L* + 0.6 * chroma), so a vivid accent beats a pale
           haze of similar lightness.
  Each role's colour is averaged in linear light; its position is the
  centroid of a slightly wider band (3 % / 2 %), normalised 0..1, which the
  WebGL gradient can use to place blobs.
* The gallery grid screenshot is the primary source (all ten styles rendered
  under the same conditions). Full-size hero screenshots are sampled too, as a
  cross-check.

All output goes to reference/_analysis/, which is git-ignored because it
contains crops of a commercial app's screenshots.

Usage:  python -I scripts/sample_palettes.py
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
REF = ROOT / "reference"
OUT = REF / "_analysis"

PATCH = 9

GRID_FILE = "Screenshot 2026-11-26 175622.png"
# Card order in the gallery grid: left to right, top to bottom.
CARD_ORDER = [
    "driftWall", "lens", "glyph", "lensGlyph", "terminal",
    "terminalGlyph", "branches", "web", "constellation", "thread",
]

# Full-size shots per style: (file, clean region as fractions x0, y0, x1, y1).
# Regions skip the top bar and the gallery's fade to black at the bottom.
HEROES: dict[str, list[tuple[str, tuple[float, float, float, float]]]] = {
    "driftWall": [
        ("Screenshot 2026-11-26 180951.png", (0.0, 0.10, 1.0, 0.62)),
        ("Screenshot 2026-11-26 175545.png", (0.0, 0.0, 1.0, 1.0)),
    ],
    "glyph": [("Screenshot 2026-11-26 181012.png", (0.0, 0.12, 1.0, 0.62))],
    "lensGlyph": [("Screenshot 2026-11-26 181006.png", (0.0, 0.12, 1.0, 0.62))],
    "terminal": [("Screenshot 2026-11-26 181019.png", (0.0, 0.12, 1.0, 0.62))],
    "branches": [
        ("Screenshot 2026-11-26 180943.png", (0.0, 0.0, 1.0, 0.62)),
        ("Screenshot 2026-11-26 180910.png", (0.0, 0.08, 1.0, 0.45)),
    ],
    "constellation": [("Screenshot 2026-11-26 181000.png", (0.0, 0.12, 1.0, 0.62))],
    "thread": [("Screenshot 2026-11-26 181027.png", (0.0, 0.12, 1.0, 0.62))],
    # The first shots (stage view, no gallery fade). The second one has large
    # light tape labels on its right half and the Windows taskbar at the
    # bottom, so only its clean left half is used.
    "dusk": [
        ("Screenshot 2026-11-26 175511.png", (0.0, 0.0, 1.0, 1.0)),
        ("Screenshot 2026-11-26 175524.png", (0.02, 0.0, 0.50, 0.90)),
    ],
}

# Flat UI fills (chat bubbles) survive the text filter, so they are masked
# explicitly: fractions of the card / of the full screenshot.
CARD_EXCLUDE = {"thread": [(0.25, 0.22, 0.75, 0.72)]}
HERO_EXCLUDE = {"Screenshot 2026-11-26 181027.png": [(0.50, 0.28, 0.97, 0.63)]}

# Values from PROMPT.md §9.1, for side-by-side comparison.
SPEC = {
    "driftWall": ("#0C243E", "#12385A", "#3B6584", "#D9824A"),
    "lens": ("#320D43", "#4E1659", "#8E2A6D", "#EA7B5C"),
    "glyph": ("#083731", "#0C5246", "#24826B", "#CDBB5C"),
    "lensGlyph": ("#391331", "#5D1D3E", "#AE424C", "#F0A070"),
    "terminal": ("#0D131D", "#131929", "#212F4B", "#C8402E"),
    "terminalGlyph": ("#121223", "#1D1837", "#422A6D", "#C0406A"),
    "branches": ("#041A13", "#082E23", "#156044", "#5FBF7F"),
    "web": ("#1D0D05", "#38190B", "#873F1B", "#E3934E"),
    "constellation": ("#06071F", "#0C0E33", "#242364", "#9A86D8"),
    "thread": ("#0A1D39", "#0D305D", "#1F5FAF", "#7FB3EE"),
    "dusk": ("#0F1628", "#1F192E", "#2E203A", "#4D2A48"),
}
ROLES = ("deep", "base", "mid", "glow")


# ---------------------------------------------------------------- colour math

def load(name: str) -> np.ndarray:
    """Load a screenshot as float sRGB in 0..1 (alpha dropped)."""
    with Image.open(REF / name) as im:
        return np.asarray(im.convert("RGB"), dtype=np.float64) / 255.0


def to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def to_lab(srgb: np.ndarray) -> np.ndarray:
    """sRGB (..., 3) in 0..1 -> CIE Lab (D65)."""
    lin = to_linear(srgb)
    m = np.array([
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ])
    xyz = lin @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]),
                     200 * (f[..., 1] - f[..., 2])], axis=-1)


def hex_of(srgb: np.ndarray) -> str:
    r, g, b = (np.clip(np.round(srgb * 255), 0, 255)).astype(int)
    return f"#{r:02X}{g:02X}{b:02X}"


def rgb_of(hex_str: str) -> np.ndarray:
    h = hex_str.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float64) / 255.0


def mean_linear(colors: np.ndarray) -> np.ndarray:
    """Average sRGB colours in linear light, return sRGB."""
    return to_srgb(to_linear(colors).mean(axis=0))


# ------------------------------------------------------------------- patches

def crop_frac(img: np.ndarray, box: tuple[float, float, float, float]) -> np.ndarray:
    h, w = img.shape[:2]
    x0, y0, x1, y1 = box
    return img[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]


def exclusion_mask(shape, boxes) -> np.ndarray:
    """Boolean mask (True = ignore) from fractional boxes."""
    h, w = shape[:2]
    mask = np.zeros((h, w), dtype=bool)
    for x0, y0, x1, y1 in boxes:
        mask[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)] = True
    return mask


def patch_stats(region: np.ndarray, excluded: np.ndarray | None = None):
    """Means, lightness std, centre positions and validity of 9x9 patches."""
    h, w, _ = region.shape
    ph, pw = h // PATCH, w // PATCH
    blocks = region[:ph * PATCH, :pw * PATCH].reshape(ph, PATCH, pw, PATCH, 3)
    means = blocks.mean(axis=(1, 3)).reshape(-1, 3)
    lightness = to_lab(blocks)[..., 0]
    std = lightness.std(axis=(1, 3)).reshape(-1)
    ys, xs = np.mgrid[0:ph, 0:pw]
    pos = np.stack([(xs + 0.5) / pw, (ys + 0.5) / ph], axis=-1).reshape(-1, 2)
    valid = np.ones(len(std), dtype=bool)
    if excluded is not None:
        ex = excluded[:ph * PATCH, :pw * PATCH].reshape(ph, PATCH, pw, PATCH)
        valid = ~ex.any(axis=(1, 3)).reshape(-1)
    return means, std, pos, valid


def clean_patches(region: np.ndarray, excluded: np.ndarray | None = None):
    """Patches with text/icons/UI removed. Returns means, Lab, positions, stats."""
    means, std, pos, valid = patch_stats(region, excluded)
    lab = to_lab(means)
    chroma = np.hypot(lab[:, 1], lab[:, 2])
    med = np.median(std[valid])
    mad = np.median(np.abs(std[valid] - med))
    std_limit = max(med + 4.0 * 1.4826 * mad, med * 1.8, 1.5)
    keep = valid & (std <= std_limit) & ~((lab[:, 0] > 70) & (chroma < 16))
    stats = {"patches": int(len(std)), "kept": int(keep.sum()),
             "grainStd": round(float(med), 2), "stdLimit": round(float(std_limit), 2)}
    return means[keep], lab[keep], pos[keep], stats


def hue_distance(a: np.ndarray, b: float) -> np.ndarray:
    d = np.abs(a - b) % 360
    return np.minimum(d, 360 - d)


def roles_from(means: np.ndarray, lab: np.ndarray, pos: np.ndarray) -> dict:
    lightness = lab[:, 0]
    chroma = np.hypot(lab[:, 1], lab[:, 2])
    hue = np.degrees(np.arctan2(lab[:, 2], lab[:, 1])) % 360
    p = lambda q: np.percentile(lightness, q)  # noqa: E731
    score = lightness + 0.6 * chroma
    base = (lightness >= p(40)) & (lightness <= p(60))
    glow = score >= np.percentile(score, 98)
    # "mid" = a lighter tone of the body hue. Without the hue limit it lands in
    # the blend zone between body and accent (e.g. grey between blue and
    # orange), which the gradient renderer recreates by blending anyway.
    base_lab = to_lab(mean_linear(means[base]))
    base_hue = float(np.degrees(np.arctan2(base_lab[2], base_lab[1])) % 360)
    band = (lightness >= p(75)) & (lightness <= p(95)) & ~glow
    mid = band & (hue_distance(hue, base_hue) <= 40)
    if mid.sum() < 5:
        mid = band
    # deep and glow are the extremes the gradient blobs peak at, so their
    # colours come from tighter bands (1 % / 0.5 %); positions use the wider
    # bands, which are steadier.
    colour_picks = {"deep": lightness <= p(1), "base": base, "mid": mid,
                    "glow": score >= np.percentile(score, 99.5)}
    position_picks = {"deep": lightness <= p(3), "base": base, "mid": mid, "glow": glow}
    out = {}
    for role in ROLES:
        out[role] = hex_of(mean_linear(means[colour_picks[role]]))
        cx, cy = pos[position_picks[role]].mean(axis=0)
        out[f"{role}At"] = [round(float(cx), 2), round(float(cy), 2)]
    return out


# --------------------------------------------------------------------- cards

def runs(flags: np.ndarray, min_len: int) -> list[tuple[int, int]]:
    """Start/end (exclusive) of True runs at least `min_len` long."""
    out, start = [], None
    for i, f in enumerate(list(flags) + [False]):
        if f and start is None:
            start = i
        elif not f and start is not None:
            if i - start >= min_len:
                out.append((start, i))
            start = None
    return out


def find_cards(img: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Bounding boxes of the gradient cards on the black gallery page."""
    h, w, _ = img.shape
    bright = img.mean(axis=2) > 0.04
    boxes = []
    for y0, y1 in runs(bright.sum(axis=1) > 0.35 * w, 80):
        cols = bright[y0:y1].sum(axis=0) > 0.5 * (y1 - y0)
        for x0, x1 in runs(cols, 120):
            boxes.append((x0, y0, x1, y1))
    return boxes


def inset(box, fx=0.025, fy=0.10):
    """Shrink a card box: a thin side margin keeps the edge blooms, a taller
    top/bottom margin clears the rounded corners and the selection outline."""
    x0, y0, x1, y1 = box
    dx, dy = int((x1 - x0) * fx), int((y1 - y0) * fy)
    return x0 + dx, y0 + dy, x1 - dx, y1 - dy


# -------------------------------------------------------------- token probes

def probe(img, box, pred, top_fraction=None, by="L"):
    """Median sRGB of pixels in a fractional box that satisfy `pred(lab)`.

    With `top_fraction`, keep only the brightest share of matching pixels
    (used for anti-aliased glyphs, whose core colour is the brightest)."""
    region = crop_frac(img, box)
    lab = to_lab(region)
    sel = pred(lab)
    px, pl = region[sel], lab[sel]
    if len(px) == 0:
        return None, 0
    if top_fraction:
        key = pl[:, 0] if by == "L" else np.hypot(pl[:, 1], pl[:, 2])
        px = px[key >= np.quantile(key, 1 - top_fraction)]
    return hex_of(np.median(px, axis=0)), int(sel.sum())


def chroma_of(lab):
    return np.hypot(lab[..., 1], lab[..., 2])


def sample_tokens() -> dict:
    t: dict[str, dict] = {}

    def put(name, result, source):
        value, count = result
        t[name] = {"value": value, "pixels": count, "source": source}

    light_neutral = lambda lab: (lab[..., 0] > 72) & (chroma_of(lab) < 16)  # noqa: E731
    dark_ink = lambda lab: lab[..., 0] < 22  # noqa: E731
    put("highlight.bg (stage shot)", probe(load("Screenshot 2026-11-26 175524.png"),
        (0.53, 0.40, 0.85, 0.72), light_neutral), "175524")
    put("highlight.bg (blue hero)", probe(load("Screenshot 2026-11-26 180951.png"),
        (0.53, 0.60, 0.68, 0.77), light_neutral), "180951")
    put("highlight.fg (blue hero)", probe(load("Screenshot 2026-11-26 180951.png"),
        (0.545, 0.635, 0.665, 0.75), dark_ink), "180951")
    put("highlight.bg (teal hero)", probe(load("Screenshot 2026-11-26 181012.png"),
        (0.69, 0.585, 0.845, 0.685), lambda lab: (lab[..., 0] > 80) & (chroma_of(lab) < 14)),
        "181012")

    code = load("Screenshot 2026-11-26 181019.png")
    red = lambda lab: (lab[..., 1] > 45) & (lab[..., 0] > 35)  # noqa: E731
    put("cursor", probe(code, (0.66, 0.48, 0.74, 0.60), red), "181019")
    lavender = lambda lab: (lab[..., 0] > 45) & (lab[..., 2] < -10)  # noqa: E731
    put("code.fg (active line)", probe(code, (0.59, 0.50, 0.69, 0.58), lavender, 0.12), "181019")
    put("code history (1 line up)", probe(code, (0.57, 0.41, 0.83, 0.47),
        lambda lab: (lab[..., 0] > 28) & (lab[..., 2] < -8), 0.35), "181019")

    chat = load("Screenshot 2026-11-26 181027.png")
    put("bubble.out", probe(chat, (0.62, 0.44, 0.95, 0.61),
        lambda lab: (lab[..., 2] < -45) & (lab[..., 0] > 45)), "181027")
    put("bubble.in", probe(chat, (0.54, 0.36, 0.86, 0.44),
        lambda lab: (chroma_of(lab) < 8) & (lab[..., 0] > 8) & (lab[..., 0] < 30)), "181027")

    ui = load("Screenshot 2026-11-26 180926.png")
    put("toggle accent", probe(ui, (0.90, 0.18, 0.98, 0.66),
        lambda lab: (lab[..., 1] > 25) & (lab[..., 2] < -15)), "180926")
    font_panel = load("Screenshot 2026-11-26 180921.png")
    put("popover bg (seen over green)", probe(font_panel, (0.72, 0.10, 0.98, 0.50),
        lambda lab: (lab[..., 0] < 24) & (chroma_of(lab) < 14)), "180921")
    put("selected row (seen over green)", probe(font_panel, (0.86, 0.115, 0.94, 0.155),
        lambda lab: (lab[..., 0] > 18) & (lab[..., 0] < 45)), "180921")
    put("pill bg (seen over green)", probe(load("Screenshot 2026-11-26 180910.png"),
        (0.38, 0.012, 0.62, 0.065), lambda lab: (lab[..., 0] < 24) & (chroma_of(lab) < 14)),
        "180910")

    # Dark text on the tape label: neutral, or tinted by the palette?
    put("highlight.fg (stage shot)", probe(load("Screenshot 2026-11-26 175524.png"),
        (0.595, 0.47, 0.81, 0.56), dark_ink), "175524")
    put("highlight.fg (teal hero)", probe(load("Screenshot 2026-11-26 181012.png"),
        (0.70, 0.60, 0.84, 0.68), dark_ink), "181012")

    # Is the tape label opaque, or white at partial opacity over the scene?
    for label, file, box in (
        ("stage shot", "Screenshot 2026-11-26 175524.png", (0.53, 0.40, 0.85, 0.72)),
        ("blue hero", "Screenshot 2026-11-26 180951.png", (0.53, 0.60, 0.68, 0.77)),
        ("teal hero", "Screenshot 2026-11-26 181012.png", (0.69, 0.585, 0.845, 0.685)),
    ):
        t[f"tape opacity if white ({label})"] = {
            "value": label_alpha(load(file), box), "pixels": 0, "source": file[-10:-4]}
    return t


def label_alpha(img: np.ndarray, box) -> str:
    """Solve observed = a*white + (1-a)*backdrop for the tape label, using a
    ring of background pixels just outside the label's bounding box."""
    h, w, _ = img.shape
    x0, y0 = int(box[0] * w), int(box[1] * h)
    region = crop_frac(img, box)
    lab = to_lab(region)
    light = (lab[..., 0] > 72) & (chroma_of(lab) < 16)
    ys, xs = np.nonzero(light)
    by0, by1, bx0, bx1 = ys.min() + y0, ys.max() + y0, xs.min() + x0, xs.max() + x0
    ring = np.zeros((h, w), dtype=bool)
    ring[max(by0 - 14, 0):by1 + 15, max(bx0 - 14, 0):bx1 + 15] = True
    ring[max(by0 - 5, 0):by1 + 6, max(bx0 - 5, 0):bx1 + 6] = False
    ring &= to_lab(img)[..., 0] < 50  # skip neighbouring words
    # Solved in gamma-encoded sRGB because that's where CSS rgba() blends.
    backdrop = np.median(img[ring], axis=0)
    observed = np.median(region[light], axis=0)
    alpha = np.clip((observed - backdrop) / (1 - backdrop), 0, 1)
    return f"{alpha.mean():.2f} (per channel {np.round(alpha, 2).tolist()})"


# -------------------------------------------------------------- review sheet

def synth_preview(pal: dict, w=240, h=150) -> np.ndarray:
    """Crude mesh-gradient mock-up: base fill plus soft deep/mid/glow blobs."""
    yy, xx = np.mgrid[0:h, 0:w]
    x, y = (xx + 0.5) / w, (yy + 0.5) / h
    col = np.broadcast_to(to_linear(rgb_of(pal["base"])), (h, w, 3)).copy()
    for role, radius, strength in (("deep", 0.55, 0.9), ("mid", 0.40, 0.75), ("glow", 0.30, 0.95)):
        px, py = pal[f"{role}At"]
        d2 = ((x - px) * (w / h)) ** 2 + (y - py) ** 2
        wgt = (strength * np.exp(-d2 / (2 * radius ** 2)))[..., None]
        col = col * (1 - wgt) + to_linear(rgb_of(pal[role])) * wgt
    return (to_srgb(col) * 255).astype(np.uint8)


def review_sheet(grid_img, card_boxes, palettes, path: Path):
    font = ImageFont.truetype("segoeui.ttf", 13)
    small = ImageFont.truetype("consola.ttf", 11)
    names = CARD_ORDER + ["dusk"]
    row_h, thumb = 170, (240, 150)
    sheet = Image.new("RGB", (1160, 40 + row_h * len(names)), (14, 14, 16))
    d = ImageDraw.Draw(sheet)
    for i, head in enumerate(["reference", "spec (PROMPT 9.1)", "sampled", "4-blob mock-up"]):
        d.text((20 + i * 285, 12), head, fill=(200, 200, 205), font=font)
    for r, name in enumerate(names):
        y = 40 + r * row_h
        if name in palettes and r < len(card_boxes):
            x0, y0, x1, y1 = card_boxes[r]
            ref = Image.fromarray((grid_img[y0:y1, x0:x1] * 255).astype(np.uint8))
        else:
            src, box = HEROES["dusk"][0]
            ref = Image.fromarray((crop_frac(load(src), box) * 255).astype(np.uint8))
        sheet.paste(ref.resize(thumb), (20, y))
        d.text((20, y + 152), name, fill=(235, 235, 240), font=font)
        for col, values in ((1, SPEC[name]), (2, [palettes[name][k] for k in ROLES])):
            for k, hx in enumerate(values):
                sx = 20 + col * 285 + k * 66
                d.rectangle([sx, y, sx + 58, y + 58], fill=hx)
                d.text((sx, y + 62), hx, fill=(190, 190, 196), font=small)
                d.text((sx, y + 76), ROLES[k], fill=(120, 120, 128), font=small)
        sheet.paste(Image.fromarray(synth_preview(palettes[name])), (20 + 3 * 285, y))
    sheet.save(path)


# ---------------------------------------------------------------------- main

def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    grid = load(GRID_FILE)
    boxes = find_cards(grid)
    if len(boxes) != len(CARD_ORDER):
        raise SystemExit(f"expected {len(CARD_ORDER)} cards, found {len(boxes)}: {boxes}")

    palettes: dict[str, dict] = {}
    report: dict[str, dict] = {}
    for name, box in zip(CARD_ORDER, boxes):
        x0, y0, x1, y1 = inset(box)
        card = grid[y0:y1, x0:x1]
        excluded = exclusion_mask(card.shape, CARD_EXCLUDE.get(name, []))
        means, lab, pos, stats = clean_patches(card, excluded)
        palettes[name] = roles_from(means, lab, pos)
        report[name] = {"card": {"box": box, **stats, **palettes[name]}}

    for name, shots in HEROES.items():
        all_means, all_lab, all_pos = [], [], []
        for file, box in shots:
            img = load(file)
            excluded = crop_frac(exclusion_mask(img.shape, HERO_EXCLUDE.get(file, [])), box)
            means, lab, pos, stats = clean_patches(crop_frac(img, box), excluded)
            all_means.append(means)
            all_lab.append(lab)
            all_pos.append(pos)
            report.setdefault(name, {}).setdefault("heroes", []).append(
                {"file": file, **stats, **roles_from(means, lab, pos)})
        combined = roles_from(np.concatenate(all_means), np.concatenate(all_lab),
                              np.concatenate(all_pos))
        report[name]["heroCombined"] = combined
        if name == "dusk":  # no gallery card for the default palette
            palettes[name] = combined

    tokens = sample_tokens()
    (OUT / "palettes.json").write_text(
        json.dumps({"palettes": palettes, "tokens": tokens, "details": report}, indent=2),
        encoding="utf-8")
    review_sheet(grid, boxes, palettes, OUT / "palette_review.png")

    print(f"{'style':14} {'role':5} {'spec':8} {'card':8} {'hero':8}  card pos")
    for name in CARD_ORDER + ["dusk"]:
        hero = report[name].get("heroCombined", {})
        for role in ROLES:
            print(f"{name:14} {role:5} {SPEC[name][ROLES.index(role)]:8} "
                  f"{palettes[name][role]:8} {hero.get(role, '-'):8}  "
                  f"{palettes[name][role + 'At']}")
        print()
    print("tokens:")
    for key, val in tokens.items():
        print(f"  {key:32} {val['value']}  ({val['pixels']} px, {val['source']})")
    print(f"\nwrote {OUT / 'palettes.json'}\nwrote {OUT / 'palette_review.png'}")


if __name__ == "__main__":
    main()
