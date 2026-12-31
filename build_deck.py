"""Build the CropWise pitch deck (11 slides, Doomsnight 2026 template).

Requirements (deck-only, not runtime):
    pip install python-pptx matplotlib pillow

Usage:
    python scripts/build_deck.py
Output:
    docs/CropWise_Doomsnight2026_Pitch.pptx

The 11 slide backgrounds are renders of the organiser's blank template
(docs/deck/backgrounds/bg-01..11.jpg). All content is added on top as native,
editable PowerPoint text and shapes. Charts are drawn live from
artifacts/metrics.json so the numbers can never drift from the model.

Placeholders to edit before sharing: [Your Name] on the cover (slide 1, and
speaker notes), and the GitHub / demo-video links on slide 11.
"""

from __future__ import annotations

import csv
import json
import tempfile
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Pt
from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
BG_DIR = DOCS / "deck" / "backgrounds"
SHOTS = DOCS / "screenshots"
METRICS = ROOT / "artifacts" / "metrics.json"
DATA = ROOT / "data" / "raw" / "crop_recommendation.csv"
OUT = DOCS / "CropWise_Doomsnight2026_Pitch.pptx"

# --------------------------------------------------------------------------
# Design tokens
# --------------------------------------------------------------------------
W, H = 842, 487                      # template aspect: 842 x 487 pt
LEFT, RIGHT, TOP, BOTTOM = 40, 802, 172, 438

WHITE = "F8FAFC"
MUTED = "A8BFB1"
DIM = "7E9C8B"
EMERALD = "22C55E"
EMERALD_L = "4ADE80"
EMERALD_P = "86EFAC"
GOLD = "EAB308"
GOLD_L = "FDE047"
AMBER = "F59E0B"
BLUE = "38BDF8"
RED = "F87171"

CARD = "07190F"
CARD2 = "0E2A1B"
INSET = "05130B"
LINE = "1F5C3A"
LINE_SOFT = "143D27"

FONT = "Segoe UI"
FONT_SEMI = "Segoe UI Semibold"
FONT_BLACK = "Segoe UI Black"
MONO = "Consolas"


def C(hexstr: str) -> RGBColor:
    return RGBColor.from_string(hexstr)


# --------------------------------------------------------------------------
# Low-level helpers
# --------------------------------------------------------------------------
def _solid(shape, color: str, alpha: float | None = None) -> None:
    shape.fill.solid()
    shape.fill.fore_color.rgb = C(color)
    if alpha is not None and alpha < 100:
        solid = shape._element.spPr.find(qn("a:solidFill"))
        srgb = solid.find(qn("a:srgbClr"))
        a = etree.SubElement(srgb, qn("a:alpha"))
        a.set("val", str(int(alpha * 1000)))


def _outline(shape, color: str | None, width: float = 0.75) -> None:
    if color is None:
        shape.line.fill.background()
    else:
        shape.line.color.rgb = C(color)
        shape.line.width = Pt(width)


def panel(
    slide,
    x: float,
    y: float,
    w: float,
    h: float,
    *,
    fill: str = CARD,
    alpha: float = 92,
    line: str | None = LINE,
    lw: float = 0.75,
    radius: float = 8,
):
    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if radius > 0 else MSO_SHAPE.RECTANGLE
    sh = slide.shapes.add_shape(shape_type, Pt(x), Pt(y), Pt(w), Pt(h))
    if radius > 0:
        sh.adjustments[0] = min(0.5, radius / min(w, h))
    _solid(sh, fill, alpha)
    _outline(sh, line, lw)
    sh.shadow.inherit = False
    if sh.has_text_frame:
        sh.text_frame.text = ""
    return sh


def rule(slide, x, y, w, h, color: str = EMERALD, alpha: float | None = None):
    sh = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Pt(x), Pt(y), Pt(w), Pt(h))
    _solid(sh, color, alpha)
    _outline(sh, None)
    sh.shadow.inherit = False
    return sh


def _style_run(run, *, size=10, color=WHITE, bold=False, italic=False,
               font=FONT, spc: float | None = None) -> None:
    f = run.font
    f.name = font
    f.size = Pt(size)
    f.bold = bold
    f.italic = italic
    f.color.rgb = C(color)
    if spc:
        run._r.get_or_add_rPr().set("spc", str(int(spc * 100)))


def _add_bullet(p, char: str, color: str, indent: float = 9) -> None:
    pPr = p._p.get_or_add_pPr()
    pPr.set("marL", str(int(Pt(indent))))
    pPr.set("indent", str(int(-Pt(indent))))
    buClr = etree.SubElement(pPr, qn("a:buClr"))
    srgb = etree.SubElement(buClr, qn("a:srgbClr"))
    srgb.set("val", color)
    buSz = etree.SubElement(pPr, qn("a:buSzPct"))
    buSz.set("val", "90000")
    buFont = etree.SubElement(pPr, qn("a:buFont"))
    buFont.set("typeface", "Arial")
    buChar = etree.SubElement(pPr, qn("a:buChar"))
    buChar.set("char", char)


def para(runs, *, size=10, color=WHITE, bold=False, font=FONT,
         align=PP_ALIGN.LEFT, space_after=0, space_before=0,
         line_spacing=1.0, bullet=None, bullet_color=EMERALD,
         bullet_indent=9):
    """Build a paragraph spec. `runs` is a str or list of (text, style) tuples."""
    if isinstance(runs, str):
        runs = [(runs, {})]
    return {
        "runs": runs, "size": size, "color": color, "bold": bold,
        "font": font, "align": align, "space_after": space_after,
        "space_before": space_before, "line_spacing": line_spacing,
        "bullet": bullet, "bullet_color": bullet_color,
        "bullet_indent": bullet_indent,
    }


def textbox(slide, x, y, w, h, paras, *, anchor=MSO_ANCHOR.TOP,
            margins=(0, 0, 0, 0), wrap=True):
    tb = slide.shapes.add_textbox(Pt(x), Pt(y), Pt(w), Pt(h))
    tf = tb.text_frame
    tf.word_wrap = wrap
    tf.margin_left, tf.margin_right, tf.margin_top, tf.margin_bottom = (Pt(m) for m in margins)
    tf.vertical_anchor = anchor
    for i, spec in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = spec["align"]
        p.line_spacing = spec["line_spacing"]
        p.space_before = Pt(spec["space_before"])
        p.space_after = Pt(spec["space_after"])
        if spec["bullet"]:
            _add_bullet(p, spec["bullet"], spec["bullet_color"], spec["bullet_indent"])
        for text, style in spec["runs"]:
            r = p.add_run()
            r.text = text
            _style_run(
                r,
                size=style.get("size", spec["size"]),
                color=style.get("color", spec["color"]),
                bold=style.get("bold", spec["bold"]),
                italic=style.get("italic", False),
                font=style.get("font", spec["font"]),
                spc=style.get("spc"),
            )
    return tb


def T(slide, x, y, w, h, text, *, size=10, color=WHITE, bold=False,
      font=FONT, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP,
      line_spacing=1.0, spc: float | None = None, wrap=True, italic=False,
      margins=(0, 0, 0, 0)):
    style = {"spc": spc} if spc else {}
    return textbox(
        slide, x, y, w, h,
        [para([(text, style)], size=size, color=color, bold=bold, font=font,
              align=align, line_spacing=line_spacing)],
        anchor=anchor, margins=margins, wrap=wrap,
    )


def pill(slide, x, y, w, h, text, *, fill=EMERALD, color="04160B",
         size=7.2, bold=True, font=FONT_SEMI, line=None):
    sh = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Pt(x), Pt(y), Pt(w), Pt(h))
    sh.adjustments[0] = 0.5
    _solid(sh, fill, None)
    _outline(sh, line)
    sh.shadow.inherit = False
    tf = sh.text_frame
    tf.word_wrap = False
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = tf.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run()
    r.text = text
    _style_run(r, size=size, color=color, bold=bold, font=font)
    return sh


def background(prs, idx: int):
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    slide.shapes.add_picture(str(BG_DIR / f"bg-{idx:02d}.jpg"), 0, 0, Pt(W), Pt(H))
    return slide


def notes(slide, text: str) -> None:
    slide.notes_slide.notes_text_frame.text = text


def micro(slide, x, y, text, *, color=EMERALD_L, size=7.6, w=360):
    return T(slide, x, y, w, 12, text, size=size, color=color, bold=True,
             font=FONT_SEMI, spc=0.9)


# --------------------------------------------------------------------------
# Charts (matplotlib, transparent -> sit on the dark cards)
# --------------------------------------------------------------------------
def build_charts(outdir: Path, metrics: dict) -> tuple[Path, Path]:
    cv = metrics["cv"]
    plt.rcParams.update({
        "font.family": "Segoe UI",
        "font.size": 7.4,
        "text.color": "#F8FAFC",
        "axes.edgecolor": "#5B7D6A",
        "xtick.color": "#9FB8A9",
        "ytick.color": "#E6F2EA",
    })

    # --- 5-fold CV macro F1 ------------------------------------------------
    items = sorted(cv.items(), key=lambda kv: kv[1]["macro_f1"])
    names = [k for k, _ in items]
    vals = [v["macro_f1"] for _, v in items]
    fig, ax = plt.subplots(figsize=(3.58, 1.38), dpi=260)
    fig.patch.set_alpha(0)
    ax.set_facecolor("none")
    colors = ["#22C55E" if n == "ExtraTrees" else "#1D6B45" for n in names]
    bars = ax.barh(names, vals, color=colors, height=0.62)
    for bar, v, n in zip(bars, vals, names):
        best = n == "ExtraTrees"
        ax.text(v + 0.0008, bar.get_y() + bar.get_height() / 2, f"{v:.4f}",
                va="center", ha="left", fontsize=7.2,
                color="#FDE047" if best else "#B7CBBF",
                fontweight="bold" if best else "normal")
    ax.set_xlim(0.94, 1.002)
    ax.set_xticks([0.95, 0.97, 0.99])
    ax.tick_params(axis="both", length=0, labelsize=7.0, pad=4)
    for lbl in ax.get_yticklabels():
        lbl.set_fontsize(7.2)
    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.xaxis.grid(True, color="#FFFFFF", alpha=0.09, linewidth=0.6)
    ax.set_axisbelow(True)
    fig.tight_layout(pad=0.15)
    cv_path = outdir / "cv_macro_f1.png"
    fig.savefig(cv_path, transparent=True)
    plt.close(fig)

    # --- permutation importance ------------------------------------------
    pretty = {
        "humidity": "Humidity", "rainfall": "Rainfall", "K": "Potassium (K)",
        "N": "Nitrogen (N)", "P": "Phosphorus (P)",
        "temperature": "Temperature", "ph": "Soil pH",
    }
    imp = sorted(metrics["feature_importance"], key=lambda d: d["importance"])
    labels = [pretty.get(d["feature"], d["feature"]) for d in imp]
    values = [d["importance"] for d in imp]
    top2 = set(labels[-2:])
    fig, ax = plt.subplots(figsize=(3.58, 1.38), dpi=260)
    fig.patch.set_alpha(0)
    ax.set_facecolor("none")
    colors = ["#EAB308" if l in top2 else "#22C55E" for l in labels]
    bars = ax.barh(labels, values, color=colors, height=0.62)
    for bar, v in zip(bars, values):
        ax.text(v + 0.006, bar.get_y() + bar.get_height() / 2, f"{v:.2f}",
                va="center", ha="left", fontsize=7.2, color="#E6F2EA")
    ax.set_xlim(0, 0.46)
    ax.set_xticks([0, 0.1, 0.2, 0.3, 0.4])
    ax.tick_params(axis="both", length=0, labelsize=7.0, pad=4)
    for lbl in ax.get_yticklabels():
        lbl.set_fontsize(7.2)
    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.xaxis.grid(True, color="#FFFFFF", alpha=0.09, linewidth=0.6)
    ax.set_axisbelow(True)
    fig.tight_layout(pad=0.15)
    imp_path = outdir / "importance.png"
    fig.savefig(imp_path, transparent=True)
    plt.close(fig)
    return cv_path, imp_path


def rounded_png(src: Path, dst: Path, radius: int = 30) -> None:
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(im, (0, 0), mask)
    out.save(dst)


# --------------------------------------------------------------------------
# Slides
# --------------------------------------------------------------------------
def slide_cover(prs, metrics):
    s = background(prs, 1)

    # Title card over the baked "Project Title / Team name / TEAM MEMBERS" area
    panel(s, 32, 246, 452, 128, fill="04130A", alpha=100, line="2B7A4E", lw=1.0, radius=10)
    micro(s, 48, 257, "TIER 1  ·  EARTH 616  ·  PROBLEM 02", color=EMERALD_L, size=7.8)
    T(s, 48, 270, 420, 46, "CropWise", size=41, color=WHITE, bold=True, font=FONT_BLACK, line_spacing=0.95)
    rule(s, 50, 320, 54, 2.4, EMERALD)
    T(s, 48, 328, 424, 18, "AI-Based Smart Crop Recommendation System",
      size=13.2, color=WHITE, bold=True, font=FONT_SEMI)
    T(s, 48, 347, 424, 16, "with an economic decision layer  ·  Doomsnight 2026 / ML Sprint",
      size=9.2, color=MUTED)

    # Footer band — fully opaque so the template's baked team boxes cannot ghost through
    panel(s, 32, 371, 612, 73, fill="04130A", alpha=100, line="1F5C3A", lw=0.9, radius=8)
    cols = [
        (48, "SOLO BUILDER", "[Your Name]", GOLD),
        (244, "TRACK", "Tier 1 · Earth 616 · Problem 02", WHITE),
        (468, "STATUS", "Working prototype · 32 tests", EMERALD_L),
    ]
    for cx, label, value, vc in cols:
        T(s, cx, 385, 200, 10, label, size=6.8, color=DIM, bold=True, spc=0.8, font=FONT_SEMI)
        T(s, cx, 400, 220, 18, value, size=10.5, color=vc, bold=True)
    rule(s, 229, 386, 0.8, 32, LINE, alpha=70)
    rule(s, 453, 386, 0.8, 32, LINE, alpha=70)

    notes(s, (
        "COVER (edit before sharing: replace [Your Name] with your name; set author in File > Info).\n\n"
        "Opening line: 'Most crop-recommendation models answer one question: what can grow here? "
        "CropWise answers two: what can grow here, and what will actually pay the farmer.'\n\n"
        "CropWise is an AI-based smart crop recommendation system with an economic decision layer, "
        "built for Doomsnight 2026 / ML Sprint — Tier 1, Earth 616, Problem 02. "
        "Solo build: model + API + dashboard + 32 tests + docs."
    ))
    return s


def slide_problem(prs, m):
    s = background(prs, 2)

    panel(s, LEFT, TOP, 392, 266, fill=CARD, alpha=91)
    micro(s, 56, 185, "THE PROBLEM STATEMENT")
    T(s, 56, 201, 360, 52, "Farmers lose money even when the crop grows.",
      size=20, color=WHITE, bold=True, font=FONT_SEMI, line_spacing=0.98)
    T(s, 56, 254, 360, 50,
      "Weather, soil, geography and unpredictable market demand turn crop choice into a gamble. "
      "A good yield can still lose money when prices collapse or water runs short.",
      size=9.6, color=MUTED, line_spacing=1.12)
    rule(s, 56, 312, 360, 0.7, LINE_SOFT)
    micro(s, 56, 322, "THE GAP", color=GOLD, size=7.6)
    T(s, 56, 338, 360, 48,
      "Most tools stop at “what can grow here?” — a classification label from soil data. "
      "The farmer still has to decide what to plant, and whether it will pay.",
      size=9.6, color=MUTED, line_spacing=1.12)
    rule(s, 56, 396, 2.6, 33, EMERALD)
    textbox(s, 66, 394, 350, 38, [
        para("CropWise answers both questions:", size=10.8, color=WHITE, bold=True, font=FONT_SEMI, space_after=2),
        para([("Can it grow here?", {"color": EMERALD_L, "bold": True}),
              ("   ·   ", {"color": DIM}),
              ("Will it pay?", {"color": GOLD_L, "bold": True})], size=9.6),
    ])

    # 2 x 2 driver cards
    drivers = [
        ("Weather", "Temperature, humidity and rainfall shift the growing window."),
        ("Soil", "N · P · K and pH vary field to field; imbalances cap yield."),
        ("Geography", "Rainfall pattern and seasonal water balance decide what survives."),
        ("Market", "Demand swings, price volatility and input costs decide profit."),
    ]
    positions = [(444, 172), (628, 172), (444, 282), (628, 282)]
    for (title, body), (x, y) in zip(drivers, positions):
        panel(s, x, y, 174, 100, fill=CARD, alpha=90)
        rule(s, x + 12, y + 13, 16, 2.2, EMERALD)
        T(s, x + 12, y + 21, 150, 18, title, size=11.8, color=WHITE, bold=True, font=FONT_SEMI)
        T(s, x + 12, y + 42, 152, 48, body, size=8.6, color=MUTED, line_spacing=1.1)

    panel(s, 444, 392, 358, 46, fill="1A1706", alpha=92, line="6B540B", lw=0.8)
    rule(s, 456, 404, 2.4, 22, GOLD)
    T(s, 466, 402, 326, 30,
      "The costly mistake: planting a crop the soil likes but the market doesn’t pay for.",
      size=9.2, color=GOLD_L, bold=True, font=FONT_SEMI, line_spacing=1.05, anchor=MSO_ANCHOR.MIDDLE)

    notes(s, (
        "PROBLEM STATEMENT (Tier 1 / Problem 02).\n\n"
        "The statement names four drivers — changing weather, soil variation, geography and unpredictable "
        "market demand — and two outcomes: reduced productivity and financial losses.\n\n"
        "Key line: 'A soil test tells a farmer what can grow. It does not tell them what to plant.' "
        "Rice in a monsoon paddy may thrive agronomically while jute or a pulse pays better per hectare, "
        "or vice versa when water is short. The gap is the decision, not the classification."
    ))
    return s


def slide_solution(prs, m):
    s = background(prs, 3)

    nodes = [
        ("01 · INPUT", "Soil + climate", "N · P · K · temperature\nhumidity · pH · rainfall"),
        ("02 · ENGINEER", "25 agronomic features", "nutrient balance · ET · water\nbalance · pH curves · GDD"),
        ("03 · PREDICT", "Suitability model", "ExtraTrees, 500 trees\nP(crop | soil) across 22 crops"),
        ("04 · DECIDE", "Economic layer", "water · demand · volatility\ninput cost · rotation penalty"),
    ]
    xs = [40, 232, 424, 616]
    for i, ((step, title, body), x) in enumerate(zip(nodes, xs)):
        panel(s, x, TOP, 182, 74, fill=CARD, alpha=92)
        micro(s, x + 11, TOP + 9, step, color=EMERALD_L, size=6.8, w=160)
        T(s, x + 11, TOP + 21, 162, 16, title, size=10.8, color=WHITE, bold=True, font=FONT_SEMI)
        T(s, x + 11, TOP + 39, 162, 30, body, size=8.0, color=MUTED, line_spacing=1.08)
        if i < 3:
            arrow = s.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Pt(x + 183.5), Pt(TOP + 31), Pt(7), Pt(11))
            _solid(arrow, EMERALD, None)
            _outline(arrow, None)
            arrow.shadow.inherit = False

    # What the farmer gets
    px, py, pw, ph = LEFT, 256, 456, 182
    panel(s, px, py, pw, ph, fill=CARD, alpha=92)
    micro(s, px + 14, py + 12, "WHAT THE FARMER GETS  ·  LIVE EXAMPLE", w=300)
    T(s, px + 14, py + 26, 200, 24, "1. Rice", size=17.5, color=WHITE, bold=True, font=FONT_BLACK)
    pill(s, px + 356, py + 29, 86, 17, "BEST OVERALL", fill=EMERALD, color="04160B", size=6.8)
    T(s, px + 14, py + 50, 420, 12,
      "Cereal  ·  120-day cycle  ·  92.2% suitability  ·  Alluvial rice belt preset",
      size=8.3, color=MUTED)

    tiles = [
        ("EXPECTED VALUE", "₹72,214", "per hectare", GOLD),
        ("NET PROFIT", "₹78,323", "water-adjusted", EMERALD_L),
        ("WATER COVERAGE", "86.7%", "1,200 mm needed", WHITE),
    ]
    tw, gap = 140, 6
    for i, (label, value, sub, vc) in enumerate(tiles):
        tx = px + 14 + i * (tw + gap)
        ty = py + 68
        panel(s, tx, ty, tw, 52, fill=CARD2, alpha=92, line=LINE_SOFT, lw=0.6, radius=6)
        T(s, tx + 9, ty + 7, tw - 16, 9, label, size=6.4, color=DIM, bold=True, spc=0.7, font=FONT_SEMI)
        T(s, tx + 9, ty + 18, tw - 16, 20, value, size=16, color=vc, bold=True, font=FONT_SEMI)
        T(s, tx + 9, ty + 38, tw - 16, 10, sub, size=7.2, color=MUTED)

    T(s, px + 14, py + 127, 428, 24,
      "▲  Water shortfall of 160 mm — budget for supplemental irrigation.",
      size=8.6, color=GOLD_L, bold=True, font=FONT_SEMI)
    T(s, px + 14, py + 148, 428, 26,
      "Plus: per-feature fit (optimal / acceptable / outside), soil diagnosis and a sowing guide — every verdict is auditable.",
      size=8.3, color=MUTED, line_spacing=1.05)

    # Right-hand principles
    principles = [
        ("Decision, not a label", "Ranked by expected value = suitability × adjusted profit."),
        ("Explainable by design", "Soil diagnosis + per-feature fit + plain-language warnings."),
        ("Real-time on CPU", "~130 ms median per recommendation · no GPU · no API keys."),
    ]
    for i, (title, body) in enumerate(principles):
        cy = 256 + i * 63
        panel(s, 508, cy, 292, 56, fill=CARD, alpha=92)
        rule(s, 520, cy + 12, 2.4, 32, EMERALD)
        T(s, 530, cy + 9, 262, 16, title, size=10.8, color=WHITE, bold=True, font=FONT_SEMI)
        T(s, 530, cy + 27, 262, 24, body, size=8.4, color=MUTED, line_spacing=1.05)

    notes(s, (
        "PROPOSED SOLUTION.\n\n"
        "Stage 1 turns 7 raw readings into 25 agronomic features (32 inputs with the raw values). "
        "Stage 2 is a 500-tree ExtraTrees classifier giving P(crop | soil) over 22 crops. "
        "Stage 3 converts each crop into an expected profit per hectare using water balance, demand index, "
        "price volatility, input cost and rotation history. Stage 4 ranks by expected value.\n\n"
        "Walk through the Rice example on screen: 92.2% suitability, ₹78,323 water-adjusted profit per hectare, "
        "86.7% water coverage and a 160 mm shortfall warning. That is the product in one card."
    ))
    return s


def slide_dataset(prs, m):
    s = background(prs, 4)

    # Observed ranges straight from the CSV
    rows = [("N", "kg/ha", "{:.0f}"), ("P", "kg/ha", "{:.0f}"), ("K", "kg/ha", "{:.0f}"),
            ("temperature", "°C", "{:.1f}"), ("humidity", "%", "{:.1f}"),
            ("ph", "", "{:.2f}"), ("rainfall", "mm/mo", "{:.1f}")]
    with DATA.open(newline="", encoding="utf-8") as fh:
        data = list(csv.DictReader(fh))
    labels_pretty = {"N": "Nitrogen (N)", "P": "Phosphorus (P)", "K": "Potassium (K)",
                     "temperature": "Temperature", "humidity": "Humidity",
                     "ph": "Soil pH", "rainfall": "Rainfall"}
    crops = sorted({r["label"] for r in data})
    n_rows = len(data)

    # Left panel — dataset at a glance + ranges
    panel(s, LEFT, TOP, 336, 266, fill=CARD, alpha=91)
    micro(s, LEFT + 15, TOP + 12, "BENCHMARK DATA", w=300)
    kpis = [("2,200", "records"), ("22", "crops"), ("100", "rows / crop")]
    for i, (v, lab) in enumerate(kpis):
        kx = LEFT + 15 + i * 104
        panel(s, kx, TOP + 30, 98, 46, fill=CARD2, alpha=92, line=LINE_SOFT, lw=0.6, radius=6)
        T(s, kx + 9, TOP + 37, 82, 20, v, size=16.5, color=EMERALD_L, bold=True, font=FONT_BLACK)
        T(s, kx + 9, TOP + 58, 82, 10, lab, size=7.2, color=MUTED)

    # feature range table (manual) — sized to leave room for the crop list below
    tx, ty = LEFT + 15, TOP + 84
    widths = [104, 132, 70]
    aligns = [PP_ALIGN.LEFT, PP_ALIGN.LEFT, PP_ALIGN.RIGHT]
    header = ["FEATURE", "OBSERVED RANGE", "MEAN"]
    hdr_h, row_h = 17, 16.2
    hdr = panel(s, tx, ty, sum(widths), hdr_h, fill="123722", alpha=94, line=None, radius=3)
    cx = tx
    for i, (title, w, al) in enumerate(zip(header, widths, aligns)):
        T(s, cx + (8 if al == PP_ALIGN.LEFT else 0), ty + 4, w - (16 if al == PP_ALIGN.LEFT else 8), 10,
          title, size=6.6, color=EMERALD_P, bold=True, spc=0.6, font=FONT_SEMI, align=al)
        cx += w
    yy = ty + hdr_h
    for ri, (key, unit, fmt) in enumerate(rows):
        vals = [float(r[key]) for r in data]
        lo, hi, mean = min(vals), max(vals), sum(vals) / len(vals)
        rng = f"{fmt.format(lo)} – {fmt.format(hi)}" + (f" {unit}" if unit else "")
        mean_s = fmt.format(mean)
        if ri % 2 == 1:
            panel(s, tx, yy, sum(widths), row_h, fill="0C2517", alpha=85, line=None, radius=0)
        cells = [labels_pretty[key], rng, mean_s]
        cx = tx
        for ci, (val, w, al) in enumerate(zip(cells, widths, aligns)):
            col = WHITE if ci == 0 else (MUTED if ci == 1 else EMERALD_P)
            bold = ci == 0
            T(s, cx + (8 if al == PP_ALIGN.LEFT else 0), yy, w - (16 if al == PP_ALIGN.LEFT else 8), row_h,
              val, size=8.0, color=col, bold=bold, align=al, anchor=MSO_ANCHOR.MIDDLE)
            cx += w
        yy += row_h

    T(s, tx, 392, 306, 40,
      "Crops (22): " + " · ".join(crops),
      size=6.9, color=DIM, line_spacing=1.1)

    # Right panel — engineered features
    rx, rw = 390, 410
    micro(s, rx, TOP + 4, "FEATURE ENGINEERING", w=360)
    T(s, rx, TOP + 16, rw, 20, "7 raw readings → 25 engineered features → 32 model inputs",
      size=12.2, color=WHITE, bold=True, font=FONT_SEMI)

    groups = [
        ("NUTRIENT BALANCE · 9", "Normalised N/P/K, total, imbalance CV, fertility index, N:P, N:K, P:K ratios."),
        ("WATER PHYSICS · 4", "Hargreaves-style reference ET, seasonal ET, water balance, aridity index."),
        ("pH CHEMISTRY · 4", "Offset from 6.5 plus separate availability curves for P (peak 6.5), K and N (peak 6.8)."),
        ("CLIMATE · 8", "GDD, temperature–humidity interaction, log rainfall, humidity deficit, temp offset, 3 flags."),
    ]
    cw, ch = 189, 75
    for i, (title, body) in enumerate(groups):
        cx = rx + (i % 2) * (cw + 8)
        cy = TOP + 42 + (i // 2) * (ch + 6)
        panel(s, cx, cy, cw, ch, fill=CARD, alpha=92)
        if i == 2:
            micro(s, cx + 11, cy + 9, title, color=GOLD_L, size=6.7, w=cw - 20)
        else:
            micro(s, cx + 11, cy + 9, title, color=EMERALD_L, size=6.7, w=cw - 20)
        T(s, cx + 11, cy + 23, cw - 22, ch - 30, body, size=8.4, color=MUTED, line_spacing=1.08)

    vy = TOP + 42 + 2 * (ch + 6) + 2
    panel(s, rx, vy, rw, BOTTOM - vy, fill="101F08", alpha=92, line="4E4A12", lw=0.7)
    rule(s, rx + 11, vy + 10, 2.4, 26, GOLD)
    T(s, rx + 21, vy + 8, rw - 34, BOTTOM - vy - 12,
      "Validation & caveats:  physical bounds on every input (pH 0–14, humidity 0–100, temperature −20–60)  ·  "
      "0 missing values  ·  balanced 100 rows/crop benchmark, not field data  ·  economics are indicative reference values, isolated in economics.py.",
      size=7.9, color=GOLD_L, line_spacing=1.1)

    notes(s, (
        "DATASET INFORMATION.\n\n"
        "Source: the public Crop Recommendation dataset (2,200 records, 22 crops, 100 rows per crop, 7 features). "
        "Ranges are on screen; pH spans 3.5–9.94, rainfall 20–299 mm/month, temperature 8.8–43.7 °C.\n\n"
        "Feature engineering: 25 stateless agronomic features using fixed reference scales, plus the 7 raw values = "
        "32 model inputs. The pH section is the part an agronomist notices: phosphorus availability peaks near 6.5, "
        "potassium rises with pH, nitrogen mineralises near 6.8 — three separate curves.\n\n"
        "Be upfront: this is a clean, balanced benchmark. The physical-bounds validator catches unit errors such as "
        "a pH logged as 65. Economics are indicative, not live mandi prices."
    ))
    return s


def slide_ml(prs, m):
    s = background(prs, 5)
    cv = m["cv"]

    # Left: model comparison table
    panel(s, LEFT, TOP, 384, 266, fill=CARD, alpha=91)
    micro(s, LEFT + 14, TOP + 12, "MODEL SELECTION", w=330)
    T(s, LEFT + 14, TOP + 24, 356, 18, "Five candidates, one metric: macro F1",
      size=12.6, color=WHITE, bold=True, font=FONT_SEMI)

    order = ["ExtraTrees", "RandomForest", "HistGradientBoosting", "LogisticRegression", "KNN"]
    tx, ty = LEFT + 14, TOP + 50
    widths = [162, 97, 97]
    aligns = [PP_ALIGN.LEFT, PP_ALIGN.CENTER, PP_ALIGN.CENTER]
    hdr_h, row_h = 20, 23.5
    panel(s, tx, ty, sum(widths), hdr_h, fill="123722", alpha=94, line=None, radius=3)
    for i, (title, w, al) in enumerate(zip(["MODEL", "CV ACCURACY", "MACRO F1 (5-FOLD)"], widths, aligns)):
        cx = tx + sum(widths[:i])
        T(s, cx + 10, ty + 5, w - 20, 11, title, size=6.6, color=EMERALD_P, bold=True, spc=0.5,
          font=FONT_SEMI, align=al)
    yy = ty + hdr_h
    for ri, name in enumerate(order):
        hi = ri == 0
        if hi:
            panel(s, tx, yy, sum(widths), row_h, fill="10391F", alpha=95, line=EMERALD, lw=0.9, radius=3)
        elif ri % 2 == 1:
            panel(s, tx, yy, sum(widths), row_h, fill="0C2517", alpha=85, line=None, radius=0)
        cells = [name + ("  ★" if hi else ""), f"{cv[name]['accuracy']:.4f}", f"{cv[name]['macro_f1']:.4f}"]
        for ci, (val, w, al) in enumerate(zip(cells, widths, aligns)):
            cx = tx + sum(widths[:ci])
            col = GOLD_L if hi and ci > 0 else (EMERALD_L if hi else (WHITE if ci == 0 else MUTED))
            T(s, cx + (10 if ci == 0 else 0), yy, w - (20 if ci == 0 else 10), row_h, val,
              size=8.8, color=col, bold=hi or ci == 0, align=al, anchor=MSO_ANCHOR.MIDDLE,
              font=FONT_SEMI if hi else FONT)
        yy += row_h

    T(s, tx, yy + 8, 356, 24,
      "Stratified 5-fold CV on 1,760 train rows (80/20 stratified holdout). "
      "Macro F1 is the selection metric so weak crops cannot hide behind accuracy.",
      size=8.2, color=MUTED, line_spacing=1.1)
    T(s, tx, 406, 356, 26,
      "All five models share the same 32 engineered inputs. The selected ExtraTrees pipeline is refit on 100% of the data for the shipped artifact.",
      size=8.0, color=DIM, line_spacing=1.08)

    # Right: why ExtraTrees + signal
    rx, rw = 440, 360
    panel(s, rx, TOP, rw, 128, fill=CARD, alpha=92)
    micro(s, rx + 14, TOP + 12, "WHY EXTRATREES?", w=320)
    bullets_a = [
        "500 randomized trees with max_features = sqrt — the right regime for 2,200 rows and 32 inputs.",
        "Captures non-linear agronomic thresholds such as pH locking up phosphorus.",
        "Beat RandomForest, HistGradientBoosting, LogisticRegression and KNN under identical CV.",
    ]
    textbox(s, rx + 14, TOP + 28, rw - 28, 92,
            [para(b, size=8.7, color=WHITE, bullet="•", bullet_color=EMERALD, space_after=4, line_spacing=1.07)
             for b in bullets_a])

    panel(s, rx, 308, rw, 130, fill=CARD, alpha=92)
    micro(s, rx + 14, 320, "ENGINEERED SIGNAL", w=320)
    bullets_b = [
        "25 derived features + 7 raw values = 32 inputs; all stateless and fixed-scale, so there is no leakage.",
        "Three separate pH-availability curves: P peaks ≈6.5, K rises with pH, N ≈6.8.",
        "Physical-bounds validator rejects unit errors (pH 0–14, humidity 0–100) before inference.",
    ]
    textbox(s, rx + 14, 336, rw - 28, 96,
            [para(b, size=8.7, color=WHITE, bullet="•", bullet_color=GOLD, space_after=4, line_spacing=1.07)
             for b in bullets_b])

    notes(s, (
        "AI / ML APPROACH.\n\n"
        "We compared five estimators under identical stratified 5-fold CV: ExtraTrees 0.9926 macro F1, "
        "RandomForest 0.9909, HistGradientBoosting 0.9864, LogisticRegression 0.9771, KNN 0.9520. "
        "ExtraTrees was selected by macro F1, not accuracy — with 22 classes, accuracy can hide a weak crop.\n\n"
        "Why trees: the problem is mostly non-linear thresholds on a small tabular dataset (2,200 rows). "
        "A neural network would be worse here and harder to explain. The model ships as a 5.7 MB joblib artifact, "
        "trained on CPU in about 30 seconds. Permutation importance agrees with agronomy: humidity and rainfall dominate."
    ))
    return s


def slide_tech(prs, m, workdir: Path):
    s = background(prs, 6)

    panel(s, LEFT, TOP, 330, 266, fill=CARD, alpha=91)
    micro(s, LEFT + 14, TOP + 12, "STACK & ARCHITECTURE", w=300)
    T(s, LEFT + 14, TOP + 24, 304, 20, "Typed, tested, CPU-only",
      size=13.4, color=WHITE, bold=True, font=FONT_SEMI)
    bullets = [
        "FastAPI + Uvicorn serves the dashboard and JSON endpoints from one process.",
        "scikit-learn 1.9.1 pipeline persisted with joblib (5.7 MB); the API never retrains.",
        "32 pytest tests — feature math, economics, ranking invariants, API contract, 422 validation.",
        "One command reproduces training and rewrites metrics.json; no GPU, no paid API keys.",
        "Dashboard: dependency-free HTML/CSS/JS with pixel-art crop sprites and Web Audio SFX + ambient music.",
    ]
    textbox(s, LEFT + 14, TOP + 48, 302, 152,
            [para(b, size=8.5, color=WHITE, bullet="•", bullet_color=EMERALD, space_after=4.5, line_spacing=1.05)
             for b in bullets])

    # Request path + endpoints (sits below the bullets, clear of the last line)
    ey = 346
    panel(s, LEFT + 14, ey, 302, BOTTOM - ey, fill=INSET, alpha=92, line=LINE_SOFT, lw=0.6, radius=5)
    micro(s, LEFT + 22, ey + 7, "REQUEST PATH & ENDPOINTS  ·  LOCAL CPU  ·  NO NETWORK CALLS", size=6.2, w=286)
    lines = [
        [("POST ", {"color": EMERALD_L, "bold": True}), ("/api/recommend", {"color": WHITE}),
         ("  →  ranked crops + fit + diagnosis", {"color": MUTED})],
        [("  validate bounds → 422  ·  32 features → ExtraTrees → economics", {"color": MUTED})],
        [("GET  ", {"color": EMERALD_L, "bold": True}),
         ("/api/crops · /api/presets · /api/metrics · /api/health", {"color": WHITE})],
        [("32 pytest tests  ·  one process  ·  ~130 ms median (CPU)", {"color": DIM, "size": 6.7})],
    ]
    textbox(s, LEFT + 22, ey + 21, 288, 66,
            [para(l, size=6.9, font=MONO, space_after=2.2, line_spacing=1.0) for l in lines])

    # real screenshot, rounded
    shot_src = SHOTS / "app-home.png"
    shot_dst = workdir / "app-home-rounded.png"
    rounded_png(shot_src, shot_dst, radius=28)
    sx, sy, sw = 400, TOP, 400
    sh = sw / 1600 * 1000  # 250
    panel(s, sx - 2.5, sy - 2.5, sw + 5, sh + 5, fill=CARD, alpha=100, line="2B7A4E", lw=1.0, radius=9)
    s.shapes.add_picture(str(shot_dst), Pt(sx), Pt(sy), Pt(sw), Pt(sh))
    T(s, sx, sy + sh + 5, sw, 12, "Live dashboard · localhost:8000 · real model output, not a mockup",
      size=7.8, color=DIM, align=PP_ALIGN.CENTER)

    notes(s, (
        "TECHNICAL IMPLEMENTATION.\n\n"
        "Left: stack — Python 3.14, scikit-learn 1.9.1, FastAPI/Uvicorn, joblib artifact, dependency-free frontend. "
        "Right: the actual dashboard, captured from the running app (not a mockup).\n\n"
        "Points to make: the API and dashboard are one process; inference is ~130 ms median on CPU (p95 ~146 ms) "
        "for a full ranked recommendation including explanations; 32 tests pass; one command retrains and rewrites "
        "metrics.json. The front end adds pixel-art crop sprites and synthesized Web Audio sound — zero asset licensing "
        "for audio. Slide 8's video backdrop is a placeholder and should be swapped for a licensed clip before public release."
    ))
    return s


def slide_results(prs, m, workdir: Path, cv_path: Path, imp_path: Path):
    s = background(prs, 7)
    h = m["holdout"]
    cv_et = m["cv"]["ExtraTrees"]

    kpis = [
        ("HOLDOUT ACCURACY", f"{h['accuracy'] * 100:.2f}%", "440 unseen records", EMERALD_L),
        ("MACRO F1", f"{h['macro_f1']:.4f}", "precision & recall balanced", EMERALD_L),
        ("TOP-3 ACCURACY", f"{h['top3_accuracy'] * 100:.0f}%", "right crop always in top 3", GOLD),
        ("5-FOLD CV MACRO F1", f"{cv_et['macro_f1']:.4f}", f"ExtraTrees · std {cv_et['std_macro_f1']:.4f}", EMERALD_L),
    ]
    for i, (label, value, sub, vc) in enumerate(kpis):
        x = 40 + i * 193
        panel(s, x, TOP, 181, 62, fill=CARD, alpha=92)
        T(s, x + 11, TOP + 6, 160, 9, label, size=6.6, color=DIM, bold=True, spc=0.7, font=FONT_SEMI)
        T(s, x + 11, TOP + 16, 160, 26, value, size=21, color=vc, bold=True, font=FONT_BLACK)
        T(s, x + 11, TOP + 45, 162, 10, sub, size=7.2, color=MUTED)

    # charts
    cy, chh = 244, 160
    for x, title, img in [(40, "5-FOLD CV  ·  MACRO F1 BY MODEL", cv_path),
                          (424, "PERMUTATION IMPORTANCE  ·  F1 DROP ON HOLDOUT", imp_path)]:
        panel(s, x, cy, 374, chh, fill=CARD, alpha=92)
        micro(s, x + 12, cy + 8, title, size=6.7, w=350)
        s.shapes.add_picture(str(img), Pt(x + 9), Pt(cy + 23), Pt(356), Pt(132))

    # caveat strip
    panel(s, LEFT, 412, 760, 26, fill="101F08", alpha=92, line="4E4A12", lw=0.6, radius=4)
    rule(s, 48, 418, 2.2, 14, GOLD)
    T(s, 56, 415, 736, 22,
      "Benchmark: balanced dataset (100 rows/crop) — 99% shows pipeline soundness, not field accuracy.  "
      "Bug caught: rainfall is mm/month → scaled by crop duration before comparing to seasonal water need.",
      size=7.7, color=GOLD_L, line_spacing=1.05, anchor=MSO_ANCHOR.MIDDLE)

    notes(s, (
        "RESULTS & EVALUATION.\n\n"
        "Holdout (20% stratified, 440 records never used for model selection): 99.09% accuracy, 0.9909 macro F1, "
        "100% top-3 accuracy. Five-fold CV on the training split: ExtraTrees 0.9926 macro F1 (std 0.0062), ahead of "
        "RandomForest 0.9909, HistGradientBoosting 0.9864, LogisticRegression 0.9771 and KNN 0.9520.\n\n"
        "Permutation importance on holdout ranks humidity (0.38) and rainfall (0.33) first, then K, N, P — "
        "consistent with agronomic intuition. State the caveat before the judges ask: 100 rows/crop is a clean "
        "benchmark, not field data. The interesting engineering story: rainfall in the dataset is mm/month; it must be "
        "scaled by crop duration before comparing with seasonal water requirements. Fixing that moved rice from "
        "about −₹3,500 to +₹78,000 per hectare in the economics layer."
    ))
    return s


def slide_application(prs, m, workdir: Path):
    s = background(prs, 8)

    shot_src = SHOTS / "app-semiarid.png"
    shot_dst = workdir / "app-semiarid-rounded.png"
    rounded_png(shot_src, shot_dst, radius=28)
    sx, sy, sw = LEFT, TOP, 402
    sh = sw / 1600 * 1000
    panel(s, sx - 2.5, sy - 2.5, sw + 5, sh + 5, fill=CARD, alpha=100, line="2B7A4E", lw=1.0, radius=9)
    s.shapes.add_picture(str(shot_dst), Pt(sx), Pt(sy), Pt(sw), Pt(sh))
    T(s, sx, sy + sh + 5, sw, 12,
      "Semi-arid preset: low fertility, alkaline pH, 62 mm/month rainfall → Mango #1, Mothbeans best soil match.",
      size=7.6, color=DIM, align=PP_ALIGN.LEFT)

    rx, rw = 452, 350
    micro(s, rx, TOP + 2, "PRACTICAL APPLICATION", w=340)
    cards = [
        ("Farmer / FPO advisor",
         "Soil test + water and market outlook → a ranked crop with ₹/ha, water gap and next actions."),
        ("Agri-fintech & input dealers",
         "Call /api/recommend to align seed, fertiliser and credit recommendations with expected profit."),
        ("Extension services & insurance",
         "The per-feature fit shows why a crop fits — and which nutrient or pH problem to correct first."),
    ]
    for i, (title, body) in enumerate(cards):
        cy = TOP + 18 + i * 68
        panel(s, rx, cy, rw, 62, fill=CARD, alpha=92)
        rule(s, rx + 12, cy + 13, 2.4, 36, EMERALD)
        T(s, rx + 22, cy + 9, rw - 34, 15, title, size=10.6, color=WHITE, bold=True, font=FONT_SEMI)
        T(s, rx + 22, cy + 27, rw - 34, 30, body, size=8.5, color=MUTED, line_spacing=1.08)

    panel(s, rx, 396, rw, 42, fill="101F08", alpha=92, line="4E4A12", lw=0.7)
    rule(s, rx + 12, 407, 2.3, 20, GOLD)
    T(s, rx + 22, 402, rw - 34, 32,
      "Runs on a laptop CPU · no GPU · no paid APIs. Swap the economics table for live mandi prices without retraining.",
      size=8.5, color=GOLD_L, bold=True, font=FONT_SEMI, line_spacing=1.06, anchor=MSO_ANCHOR.MIDDLE)

    notes(s, (
        "PRACTICAL APPLICATION.\n\n"
        "Three users: (1) farmers and FPO advisors — enter soil test, water available and market outlook, get a ranked "
        "shortlist with ₹/ha and warnings; (2) agri-fintech and input dealers — call the API to align seed, fertiliser "
        "and credit with expected profit; (3) extension services and insurers — use the per-feature fit to see why a "
        "crop fits and what to fix.\n\n"
        "The screenshot shows a different preset (semi-arid, alkaline, low rainfall): Mango ranks first on expected "
        "value while Mothbeans is the best pure soil match — that difference is the economic layer doing its job. "
        "Everything runs locally on CPU; economics are isolated in one table so a live mandi feed can replace them."
    ))
    return s


def slide_future(prs, m):
    s = background(prs, 9)

    cards = [
        ("01 · MARKET", "Live mandi prices + demand forecast",
         "Replace indicative economics with APMC/mandi price feeds and short-horizon demand and price forecasts, with price-risk alerts.",
         "→ touches economics.py only; no model retrain."),
        ("02 · ACCESS", "Multilingual voice advisory",
         "Hindi, Bengali and Hinglish input/output; speech plus SMS/IVR so low-literacy farmers can use it without a smartphone app.",
         "→ voice layer over the same /api/recommend."),
        ("03 · PLANNING", "Multi-season rotation planner",
         "Optimise 2–3 seasons jointly: residual soil nutrients, water budgets and rotation penalties across cycles.",
         "→ extends the rotation penalty into a planner."),
        ("04 · RIGOR", "Field validation + offline PWA",
         "Validate on real soil-lab and weather data; handle missing values, sensor drift and class imbalance; package an offline mobile/PWA mode.",
         "→ the honest path from benchmark to field."),
    ]
    for i, (tag, title, body, foot) in enumerate(cards):
        x = 40 + (i % 2) * 384
        y = TOP + (i // 2) * 138
        panel(s, x, y, 376, 126, fill=CARD, alpha=92)
        micro(s, x + 16, y + 12, tag, color=GOLD_L, size=6.8, w=320)
        T(s, x + 16, y + 25, 344, 20, title, size=13.2, color=WHITE, bold=True, font=FONT_SEMI)
        T(s, x + 16, y + 49, 344, 44, body, size=8.9, color=MUTED, line_spacing=1.1)
        rule(s, x + 16, y + 98, 344, 0.6, LINE_SOFT)
        T(s, x + 16, y + 104, 344, 14, foot, size=8.0, color=EMERALD_P, bold=True, font=FONT_SEMI)

    notes(s, (
        "FUTURE SCOPE.\n\n"
        "Be specific about what is close and what is not. The economics layer is isolated, so swapping indicative "
        "numbers for a live APMC/mandi feed is a data-integration change, not a model retrain. Multilingual voice "
        "(Hindi/Bengali/Hinglish) and IVR widen access beyond smartphone users. A multi-season planner extends "
        "today's single-step rotation penalty. Real field validation with soil-lab and weather data is the necessary "
        "next step before claiming field-level accuracy."
    ))
    return s


def slide_ack(prs, m):
    s = background(prs, 10)

    panel(s, LEFT, TOP, 760, 266, fill=CARD, alpha=92)
    micro(s, 58, 185, "WITH GRATITUDE")
    T(s, 58, 199, 724, 24, "Thank you to the people who made this sprint possible.",
      size=16, color=WHITE, bold=True, font=FONT_SEMI)

    cols = [
        ("GOOGLE DEVELOPER GROUPS", "On Campus · NSEC",
         "For organising Doomsnight 2026 / ML Sprint and framing the smart-crop recommendation problem."),
        ("ORGANISERS, MENTORS & SPEAKERS", "The Survivors",
         "For the speaker sessions, the mentoring block and candid feedback throughout the week."),
        ("OPEN-SOURCE COMMUNITY", "Tools & data",
         "Crop Recommendation dataset (Kaggle, 2,200 records); scikit-learn, FastAPI, pandas, NumPy, Uvicorn and pytest."),
    ]
    for i, (eyebrow, title, body) in enumerate(cols):
        cx = 58 + i * 247
        rule(s, cx, 238, 34, 2.2, EMERALD)
        T(s, cx, 248, 226, 9, eyebrow, size=6.5, color=EMERALD_L, bold=True, spc=0.7, font=FONT_SEMI)
        T(s, cx, 261, 226, 18, title, size=11.8, color=WHITE, bold=True, font=FONT_SEMI)
        T(s, cx, 283, 224, 62, body, size=8.8, color=MUTED, line_spacing=1.12)

    panel(s, 58, 360, 724, 64, fill=INSET, alpha=92, line=LINE_SOFT, lw=0.6, radius=6)
    T(s, 72, 370, 696, 16, "Built solo for Doomsnight 2026 / ML Sprint — Tier 1 (Earth 616) · Problem 02",
      size=10, color=EMERALD_L, bold=True, font=FONT_SEMI)
    T(s, 72, 390, 696, 26,
      "Note: crop economics are indicative reference values compiled from public Indian agronomy/APMC ranges — not a live mandi feed. "
      "The background video in the local demo is a third-party gameplay clip and should be replaced with licensed footage before public release.",
      size=7.8, color=MUTED, line_spacing=1.08)

    notes(s, (
        "ACKNOWLEDGEMENTS.\n\n"
        "Thank GDG On Campus NSEC for the problem statement and the sprint format, the organisers/mentors/speakers "
        "(the Survivors) for feedback, and the open-source ecosystem — the Kaggle Crop Recommendation dataset, "
        "scikit-learn, FastAPI, pandas, NumPy and pytest.\n\n"
        "Disclosure: this is a solo practice build. Before publishing the repo, replace the demo background clip with "
        "licensed footage and keep the indicative-economics caveat visible."
    ))
    return s


def slide_links(prs, m):
    s = background(prs, 11)

    panel(s, LEFT, TOP, 760, 266, fill="05170D", alpha=100, line="2B7A4E", lw=0.9)
    micro(s, 58, 185, "PROJECT LINKS")

    cards = [
        (200, "GITHUB REPOSITORY", "github.com/", "[your-username]", "/cropwise",
         "Source code · README · tests · this deck  (add the link after pushing)"),
        (272, "DEMO VIDEO", "", "[ paste demo video link here ]", "",
         "2–3 minute walkthrough · dashboard + live re-ranking  (add after recording)"),
    ]
    for cy, label, pre, placeholder, post, sub in cards:
        panel(s, 58, cy, 724, 64, fill=CARD, alpha=100, line=LINE, lw=0.7, radius=7)
        T(s, 74, cy + 9, 300, 9, label, size=6.8, color=EMERALD_L, bold=True, spc=0.8, font=FONT_SEMI)
        runs = []
        if pre:
            runs.append((pre, {"color": WHITE, "bold": True}))
        runs.append((placeholder, {"color": GOLD_L, "bold": True}))
        if post:
            runs.append((post, {"color": WHITE, "bold": True}))
        textbox(s, 74, cy + 22, 694, 20, [para(runs, size=14.5, font=FONT_SEMI)])
        T(s, 74, cy + 43, 694, 14, sub, size=7.8, color=MUTED)

    T(s, 58, 352, 724, 34, "THANK YOU.", size=25, color=WHITE, bold=True, font=FONT_BLACK,
      align=PP_ALIGN.CENTER)
    T(s, 58, 388, 724, 14, "CropWise — grow the right crop, and grow it profitably.",
      size=9.6, color=EMERALD_L, bold=True, font=FONT_SEMI, align=PP_ALIGN.CENTER)
    T(s, 58, 412, 724, 12, "Replace the bracketed placeholders before sharing this deck.",
      size=7.4, color=DIM, align=PP_ALIGN.CENTER)

    notes(s, (
        "LINKS / CLOSING.\n\n"
        "BEFORE SHARING — replace: [your-username] with the real GitHub repo URL, and the demo-video placeholder with "
        "the actual link. Cover slide: replace [Your Name].\n\n"
        "Closing line: 'CropWise does not just tell a farmer what the soil can grow. It tells them what the soil can "
        "grow profitably — and shows its reasoning. That is the difference between a model and a decision.'\n"
        "Then invite questions: evaluation protocol, economics assumptions, the rainfall unit fix, or production."
    ))
    return s


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------
def main() -> None:
    metrics = json.loads(METRICS.read_text(encoding="utf-8"))
    assert (BG_DIR / "bg-01.jpg").exists(), "Run the background extraction first (docs/deck/backgrounds)."
    for shot in ("app-home.png", "app-semiarid.png"):
        assert (SHOTS / shot).exists(), f"Missing screenshot docs/screenshots/{shot}"

    prs = Presentation()
    prs.slide_width = Pt(W)
    prs.slide_height = Pt(H)

    with tempfile.TemporaryDirectory(prefix="cropwise-deck-") as tmp:
        workdir = Path(tmp)
        cv_path, imp_path = build_charts(workdir, metrics)

        slide_cover(prs, metrics)
        slide_problem(prs, metrics)
        slide_solution(prs, metrics)
        slide_dataset(prs, metrics)
        slide_ml(prs, metrics)
        slide_tech(prs, metrics, workdir)
        slide_results(prs, metrics, workdir, cv_path, imp_path)
        slide_application(prs, metrics, workdir)
        slide_future(prs, metrics)
        slide_ack(prs, metrics)
        slide_links(prs, metrics)

        cp = prs.core_properties
        cp.title = "CropWise — AI-Based Smart Crop Recommendation System"
        cp.subject = "Doomsnight 2026 / ML Sprint — Tier 1 (Earth 616) · Problem 02"
        cp.author = "[Your Name]"
        cp.keywords = "crop recommendation, agronomy, machine learning, FastAPI, Doomsnight 2026"
        cp.comments = "Generated by scripts/build_deck.py. Edit bracketed placeholders before sharing."

        OUT.parent.mkdir(parents=True, exist_ok=True)
        prs.save(OUT)

    print(f"Wrote {OUT}  ({OUT.stat().st_size / 1e6:.2f} MB, {len(prs.slides)} slides)")


if __name__ == "__main__":
    main()
