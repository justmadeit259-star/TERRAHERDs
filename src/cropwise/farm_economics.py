"""Round 12: whole-farm economics engine (crop + livestock + synergy).

The crop recommender shows one crop's per-hectare economics. This module turns
those reference values into a whole-plot P&L statement the farmer can read:

* gross revenue, input cost split into seeds / fertilizer / irrigation / labour,
  net profit, ROI and break-even yield for the selected crop,
* every figure scaled to the chosen **area unit** (ha / acre / bigha) and
  **plot size**,
* optional livestock plan folded in as an annual enterprise,
* synergy savings when both enterprises exist — crop residue (straw / stubble)
  displaces bought feed and livestock manure displaces bought NPK fertilizer,
* a combined farm P&L (crop season + 12 months of livestock + synergy), plus
  money strings formatted in the chosen currency style (₹ Lakh / ₹ Full).

All reference prices are indicative Indian values, deliberately kept in small
editable tables so live mandi / feed / fertilizer feeds can replace them.
"""

from __future__ import annotations

import math
from typing import Any

from .animal import ANIMAL_PROFILES
from .economics import (
    CATEGORY_LABELS,
    CROP_PROFILES,
    adjusted_profit,
    demand_factor,
    get_profile,
    risk_discount,
    water_coverage,
)

# ---------------------------------------------------------------------------
# Area and money conventions (kept in step with web/app.js AREA_UNITS)
# ---------------------------------------------------------------------------
AREAS_PER_HECTARE = {"ha": 1.0, "acre": 2.47, "bigha": 4.0}
AREA_UNIT_HA = {unit: 1.0 / per_ha for unit, per_ha in AREAS_PER_HECTARE.items()}
AREA_UNITS = tuple(AREAS_PER_HECTARE)
MONEY_FORMATS = ("lakh", "full")

MAX_PLOT_SIZE = 100_000.0

# ---------------------------------------------------------------------------
# Cost split (share of total input cost per hectare, by crop category)
# ---------------------------------------------------------------------------
COST_SPLIT: dict[str, dict[str, float]] = {
    "cereal": {"seeds": 0.15, "fertilizer": 0.35, "irrigation": 0.20, "labour": 0.30},
    "pulse": {"seeds": 0.22, "fertilizer": 0.20, "irrigation": 0.15, "labour": 0.43},
    "fruit": {"seeds": 0.30, "fertilizer": 0.25, "irrigation": 0.20, "labour": 0.25},
    "plantation": {"seeds": 0.25, "fertilizer": 0.25, "irrigation": 0.20, "labour": 0.30},
    "fibre": {"seeds": 0.18, "fertilizer": 0.32, "irrigation": 0.20, "labour": 0.30},
}
DEFAULT_COST_SPLIT = {"seeds": 0.20, "fertilizer": 0.30, "irrigation": 0.20, "labour": 0.30}
COST_HEADS = ("seeds", "fertilizer", "irrigation", "labour")

# ---------------------------------------------------------------------------
# Synergy reference values
# ---------------------------------------------------------------------------
# Tonnes of economically usable residue (straw / stubble / haulms) per tonne of
# primary produce, by crop category.
RESIDUE_RATIO: dict[str, float] = {
    "cereal": 1.3,
    "pulse": 1.0,
    "fibre": 1.5,
    "fruit": 0.4,
    "plantation": 0.5,
    "oilseed": 1.2,
}
DEFAULT_RESIDUE_RATIO = 0.8
# Share of residue a farmer can realistically collect and feed.
RESIDUE_USABLE_FRACTION = 0.5
# On-farm value of dry fodder (₹ per kg).
RESIDUE_FEED_VALUE_INR_KG = 2.0

# Share of a livestock enterprise's annual feed bill that crop residue can
# displace, by animal type (poultry litter is not a fodder source).
ANIMAL_RESIDUE_FEED_SHARE = {"cow_buffalo": 0.35, "goat": 0.30, "poultry": 0.05}
CUSTOM_RESIDUE_FEED_SHARE = 0.15

# Manure / compost produced per animal per month (kg) and its plant-nutrient
# content (N, P, K as % of fresh weight).
MANURE_KG_PER_MONTH = {"cow_buffalo": 300.0, "poultry": 4.0, "goat": 12.0}
CUSTOM_MANURE_KG_PER_MONTH = 10.0
MANURE_NPK_PCT: dict[str, dict[str, float]] = {
    "cow_buffalo": {"N": 0.50, "P": 0.25, "K": 0.50},
    "poultry": {"N": 1.50, "P": 0.75, "K": 0.60},
    "goat": {"N": 0.90, "P": 0.40, "K": 0.80},
    "custom": {"N": 0.60, "P": 0.30, "K": 0.50},
}
# Fertilizer replacement value of manure nutrients (₹ per kg of N, P, K).
NUTRIENT_PRICE_INR_KG = {"N": 13.0, "P": 59.0, "K": 57.0}

SUMMARY_NOTE = (
    "Indicative reference values. Crop P&L is for one season on your plot; "
    "livestock P&L is annual (12 months). Synergy savings are capped at the "
    "crop's own fertilizer bill and the herd's feed bill."
)


# ---------------------------------------------------------------------------
# Formatting helpers (mirror web/app.js formatMoney / Indian grouping)
# ---------------------------------------------------------------------------
def _indian_group(digits: str) -> str:
    """Group a non-negative integer string in the Indian 2-2-3 system."""
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    groups: list[str] = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return ",".join(groups) + "," + tail


def format_inr(value: float | None, money_format: str = "lakh") -> str:
    """Format rupees like the dashboard: ₹8.77 L / ₹1.25 Cr or ₹8,77,000."""
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        return "—"
    if not math.isfinite(float(value)):
        return "—"
    n = float(value)
    sign = "−" if n < 0 else ""
    amount = abs(n)
    if money_format != "full":
        if amount >= 1e7:
            return f"{sign}₹{amount / 1e7:.2f} Cr"
        if amount >= 1e5:
            return f"{sign}₹{amount / 1e5:.2f} L"
    # Math.round-style half-up rounding, matching web/app.js formatMoney.
    return f"{sign}₹{_indian_group(str(int(math.floor(amount + 0.5))))}"


def format_quantity(value: float | None, unit: str = "", digits: int = 1) -> str:
    """Format a quantity such as quintals with Indian grouping."""
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        return "—"
    if not math.isfinite(float(value)):
        return "—"
    n = float(value)
    sign = "−" if n < 0 else ""
    text = f"{abs(n):.{digits}f}"
    whole, _, frac = text.partition(".")
    out = sign + _indian_group(whole) + (("." + frac) if frac else "")
    return f"{out} {unit}".strip()


def format_pct(value: float | None, digits: int = 1) -> str:
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        return "—"
    if not math.isfinite(float(value)):
        return "—"
    return f"{float(value):.{digits}f}%"


def _num(value: Any) -> float:
    """Coerce to a finite float, defaulting to 0.0 (never NaN / inf)."""
    try:
        n = float(value)
    except (TypeError, ValueError):
        return 0.0
    return n if math.isfinite(n) else 0.0


def _r(value: Any, digits: int = 2) -> float:
    return round(_num(value), digits)


# ---------------------------------------------------------------------------
# Crop side
# ---------------------------------------------------------------------------
def default_crop_for(
    soil: dict[str, float], irrigation_mm: float = 0.0, market_pressure: float = 0.0
) -> str:
    """Best crop by water- and market-adjusted profit (no model needed)."""
    rainfall = _num(soil.get("rainfall"))
    best_name = "rice"
    best_profit = -math.inf
    for name, profile in CROP_PROFILES.items():
        profit = adjusted_profit(
            profile, rainfall, max(0.0, _num(irrigation_mm)), _num(market_pressure)
        )
        if profit > best_profit:
            best_name, best_profit = name, profit
    return best_name


def cost_split_for(category: str, cost_inr_ha: float) -> dict[str, dict[str, float]]:
    """Split a per-hectare input cost into seeds, fertilizer, irrigation, labour."""
    shares = COST_SPLIT.get(category, DEFAULT_COST_SPLIT)
    cost = max(0.0, _num(cost_inr_ha))
    amounts: dict[str, float] = {}
    running = 0.0
    for head in COST_HEADS[:-1]:
        amount = round(cost * shares[head], 2)
        amounts[head] = amount
        running += amount
    amounts["labour"] = round(max(0.0, cost - running), 2)
    return {
        head: {"share": round(shares[head], 4), "pct": round(shares[head] * 100.0, 1),
               "per_ha": amounts[head]}
        for head in COST_HEADS
    }


def crop_breakdown(
    crop: str,
    soil: dict[str, float],
    irrigation_mm: float = 0.0,
    market_pressure: float = 0.0,
    area_unit: str = "ha",
    plot_size: float = 1.0,
) -> dict[str, Any]:
    """Full crop P&L for the plot, plus per-unit and per-hectare references."""
    profile = get_profile(crop)
    rainfall = _num(soil.get("rainfall"))
    irrigation = max(0.0, _num(irrigation_mm))
    market = _num(market_pressure)

    coverage = water_coverage(profile, rainfall, irrigation)
    mkt = demand_factor(profile, market)
    risk = risk_discount(profile)
    effective_price = profile.price_inr_qtl * mkt * risk * coverage

    gross_ha = profile.gross_revenue * mkt * risk * coverage
    cost_ha = profile.cost_inr_ha
    net_ha = gross_ha - cost_ha

    units_per_ha = AREAS_PER_HECTARE[area_unit]
    area_ha = plot_size * AREA_UNIT_HA[area_unit]

    def per_unit(v_ha: float) -> float:
        return v_ha / units_per_ha

    def total(v_ha: float) -> float:
        return v_ha * area_ha

    break_even_ha: float | None = None
    if effective_price > 1e-9:
        break_even_ha = cost_ha / effective_price
    expected_yield_ha = profile.yield_qtl_ha * coverage

    split = cost_split_for(profile.category, cost_ha)
    cost_split: dict[str, dict[str, float]] = {}
    for head in COST_HEADS:
        per_ha = split[head]["per_ha"]
        cost_split[head] = {
            "pct": split[head]["pct"],
            "share": split[head]["share"],
            "per_ha": _r(per_ha),
            "per_unit": _r(per_unit(per_ha)),
            "total": _r(total(per_ha)),
        }

    total_cost = total(cost_ha)
    total_net = total(net_ha)
    roi_pct = (total_net / total_cost * 100.0) if total_cost > 0 else 0.0

    def _be(fn) -> float | None:
        return None if break_even_ha is None else _r(fn(break_even_ha), 2)

    return {
        "crop": profile.name,
        "category": profile.category,
        "category_label": CATEGORY_LABELS.get(profile.category, profile.category),
        "yield_qtl_ha": profile.yield_qtl_ha,
        "price_inr_qtl": profile.price_inr_qtl,
        "duration_days": profile.duration_days,
        "water_need_mm": profile.water_need_mm,
        "water_coverage": round(coverage, 4),
        "market_factor": round(mkt, 4),
        "risk_discount": round(risk, 4),
        "effective_price_inr_qtl": round(effective_price, 2),
        "per_hectare": {
            "gross_revenue": _r(gross_ha),
            "input_cost": _r(cost_ha),
            "net_profit": _r(net_ha),
            "break_even_yield_qtl": _r(break_even_ha, 2) if break_even_ha is not None else None,
            "expected_yield_qtl": _r(expected_yield_ha, 2),
            "roi_pct": _r((net_ha / cost_ha * 100.0) if cost_ha > 0 else 0.0, 1),
        },
        "per_unit": {
            "gross_revenue": _r(per_unit(gross_ha)),
            "input_cost": _r(per_unit(cost_ha)),
            "net_profit": _r(per_unit(net_ha)),
            "break_even_yield_qtl": _be(per_unit),
            "expected_yield_qtl": _r(per_unit(expected_yield_ha), 2),
        },
        "total": {
            "gross_revenue": _r(total(gross_ha)),
            "input_cost": _r(total_cost),
            "net_profit": _r(total_net),
            "break_even_yield_qtl": _be(total),
            "expected_yield_qtl": _r(total(expected_yield_ha), 2),
        },
        "cost_split": cost_split,
        "roi_pct": _r(roi_pct, 1),
        "break_even_yield_qtl": _be(per_unit),
        "break_even_yield_total_qtl": _be(total),
        "break_even_price_inr_qtl": _r(
            (cost_ha / profile.yield_qtl_ha * mkt * risk * coverage)
            if profile.yield_qtl_ha > 0 else 0.0
        ),
        "expected_yield_qtl": _r(per_unit(expected_yield_ha), 2),
        "expected_yield_total_qtl": _r(total(expected_yield_ha), 2),
    }


# ---------------------------------------------------------------------------
# Livestock side + synergy
# ---------------------------------------------------------------------------
def _animal_type_key(plan: dict[str, Any]) -> str:
    if plan.get("custom"):
        return "custom"
    raw = str(plan.get("animal_type") or plan.get("input", {}).get("animal_type") or "")
    return raw if raw in ANIMAL_PROFILES else "cow_buffalo"


def animal_component(plan: dict[str, Any] | None) -> dict[str, Any] | None:
    """Normalise a livestock planner result into annual enterprise figures."""
    if not plan:
        return None
    np = plan.get("net_profit") or {}
    ration = plan.get("daily_feed_ration") or {}
    inputs = plan.get("input") or {}
    herd = max(1, int(_num(inputs.get("herd_size")) or 1))
    monthly_profit = _num(np.get("monthly", plan.get("monthly_profit_est")))
    annual_profit = _num(np.get("annual", monthly_profit * 12.0))
    monthly_revenue = _num(np.get("monthly_revenue"))
    monthly_feed = _num(np.get("monthly_feed_cost", ration.get("monthly_cost")))
    monthly_other = _num(np.get("monthly_other_cost"))
    return {
        "type": str(inputs.get("animal_type") or plan.get("animal_type") or ""),
        "label": str(plan.get("animal_label") or inputs.get("animal_type") or "Livestock"),
        "custom": bool(plan.get("custom")),
        "herd_size": herd,
        "monthly_net_profit": _r(monthly_profit),
        "annual_net_profit": _r(annual_profit),
        "monthly_revenue": _r(monthly_revenue),
        "annual_revenue": _r(monthly_revenue * 12.0),
        "monthly_feed_cost": _r(monthly_feed),
        "annual_feed_cost": _r(monthly_feed * 12.0),
        "monthly_other_cost": _r(monthly_other),
        "annual_other_cost": _r(monthly_other * 12.0),
        "margin_pct": _r(np.get("margin_pct"), 1),
        "status": str(plan.get("status") or "good"),
        "alerts": int(len(plan.get("alerts") or [])),
    }


def synergy_savings(
    crop: dict[str, Any], animal: dict[str, Any] | None, area_hectares: float,
    plan: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Crop-residue feed saving + livestock-manure NPK fertilizer saving."""
    if animal is None:
        return {
            "has_animal": False,
            "residue_feed_saving": 0.0,
            "manure_fertilizer_saving": 0.0,
            "total_saving": 0.0,
            "residue": {
                "available_kg": 0.0, "usable_kg": 0.0, "value": 0.0, "cap": 0.0,
                "feed_cost_annual": 0.0, "share": 0.0,
            },
            "manure": {
                "manure_kg_year": 0.0, "npk_kg": {"N": 0.0, "P": 0.0, "K": 0.0},
                "npk_value": 0.0, "cap": 0.0,
            },
        }

    profile = get_profile(crop["crop"])
    animal_key = _animal_type_key(plan or {})
    residue_ratio = RESIDUE_RATIO.get(profile.category, DEFAULT_RESIDUE_RATIO)

    # --- Crop residue -> feed ---
    grain_kg = profile.yield_qtl_ha * 100.0 * area_hectares
    available_kg = grain_kg * residue_ratio
    usable_kg = available_kg * RESIDUE_USABLE_FRACTION
    residue_value = usable_kg * RESIDUE_FEED_VALUE_INR_KG
    feed_share = (
        CUSTOM_RESIDUE_FEED_SHARE if animal["custom"]
        else ANIMAL_RESIDUE_FEED_SHARE.get(animal_key, 0.20)
    )
    feed_cap = animal["annual_feed_cost"] * feed_share
    residue_saving = min(residue_value, feed_cap)

    # --- Livestock manure -> fertilizer (NPK replacement value) ---
    if animal["custom"]:
        manure_kg_year = CUSTOM_MANURE_KG_PER_MONTH * animal["herd_size"] * 12.0
    else:
        manure_kg_year = MANURE_KG_PER_MONTH.get(animal_key, 10.0) * animal["herd_size"] * 12.0
    npk_pct = MANURE_NPK_PCT.get(animal_key if not animal["custom"] else "custom",
                                 MANURE_NPK_PCT["custom"])
    npk_kg = {n: manure_kg_year * npk_pct[n] / 100.0 for n in ("N", "P", "K")}
    npk_value = sum(npk_kg[n] * NUTRIENT_PRICE_INR_KG[n] for n in ("N", "P", "K"))
    fert_cap = _num(crop["cost_split"]["fertilizer"]["total"])
    manure_saving = min(npk_value, fert_cap)

    total_saving = residue_saving + manure_saving
    return {
        "has_animal": True,
        "residue_feed_saving": _r(residue_saving),
        "manure_fertilizer_saving": _r(manure_saving),
        "total_saving": _r(total_saving),
        "residue": {
            "ratio": residue_ratio,
            "available_kg": _r(available_kg),
            "usable_kg": _r(usable_kg),
            "usable_tonnes": _r(usable_kg / 1000.0),
            "value": _r(residue_value),
            "cap": _r(feed_cap),
            "feed_cost_annual": _r(animal["annual_feed_cost"]),
            "share": feed_share,
            "saving": _r(residue_saving),
            "binding": "residue" if residue_value <= feed_cap else "feed_bill",
        },
        "manure": {
            "manure_kg_year": _r(manure_kg_year),
            "manure_tonnes_year": _r(manure_kg_year / 1000.0),
            "npk_pct": npk_pct,
            "npk_kg": {n: _r(npk_kg[n]) for n in ("N", "P", "K")},
            "npk_value": _r(npk_value),
            "cap": _r(fert_cap),
            "saving": _r(manure_saving),
            "binding": "manure" if npk_value <= fert_cap else "fertilizer_bill",
        },
    }


# ---------------------------------------------------------------------------
# Public summary builder
# ---------------------------------------------------------------------------
def build_economics_summary(
    *,
    soil: dict[str, float],
    crop: str | None = None,
    irrigation_mm: float = 0.0,
    previous_crop: str | None = None,
    market_pressure: float = 0.0,
    area_unit: str = "ha",
    plot_size: float = 1.0,
    money_format: str = "lakh",
    animal_plan: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the full economics summary returned by POST /api/economics/summary."""
    if area_unit not in AREAS_PER_HECTARE:
        raise ValueError("area_unit must be one of ha, acre or bigha.")
    if money_format not in MONEY_FORMATS:
        raise ValueError("money_format must be lakh or full.")
    plot_size = _num(plot_size)
    if plot_size <= 0 or plot_size > MAX_PLOT_SIZE:
        raise ValueError(f"plot_size must be greater than 0 and at most {int(MAX_PLOT_SIZE)}.")

    chosen = (crop or "").strip().lower() or default_crop_for(soil, irrigation_mm, market_pressure)
    if chosen not in CROP_PROFILES:
        raise ValueError(f"Unknown crop for the economics summary: {crop!r}.")

    area_hectares = plot_size * AREA_UNIT_HA[area_unit]
    crop_part = crop_breakdown(
        chosen, soil, irrigation_mm=irrigation_mm, market_pressure=market_pressure,
        area_unit=area_unit, plot_size=plot_size,
    )
    animal = animal_component(animal_plan)
    synergy = synergy_savings(crop_part, animal, area_hectares, animal_plan)

    crop_net = crop_part["total"]["net_profit"]
    crop_rev = crop_part["total"]["gross_revenue"]
    crop_cost = crop_part["total"]["input_cost"]
    animal_net = animal["annual_net_profit"] if animal else 0.0
    animal_rev = animal["annual_revenue"] if animal else 0.0
    animal_cost = (
        animal["annual_feed_cost"] + animal["annual_other_cost"] if animal else 0.0
    )
    synergy_total = synergy["total_saving"]

    combined_net = crop_net + animal_net + synergy_total
    combined_revenue = crop_rev + animal_rev
    combined_cost = max(0.0, crop_cost + animal_cost - synergy_total)
    combined_roi = (combined_net / combined_cost * 100.0) if combined_cost > 0 else 0.0

    unit_label = area_unit
    be_unit = crop_part["break_even_yield_qtl"]
    expected_unit = crop_part["expected_yield_qtl"]
    be_total = crop_part["break_even_yield_total_qtl"]
    expected_total = crop_part["expected_yield_total_qtl"]

    formatted: dict[str, str] = {
        "gross_revenue": format_inr(crop_rev, money_format),
        "input_cost": format_inr(crop_cost, money_format),
        "net_profit": format_inr(crop_net, money_format),
        "roi_pct": format_pct(crop_part["roi_pct"]),
        "seeds": format_inr(crop_part["cost_split"]["seeds"]["total"], money_format),
        "fertilizer": format_inr(crop_part["cost_split"]["fertilizer"]["total"], money_format),
        "irrigation": format_inr(crop_part["cost_split"]["irrigation"]["total"], money_format),
        "labour": format_inr(crop_part["cost_split"]["labour"]["total"], money_format),
        "break_even_yield": format_quantity(be_unit, f"qtl/{unit_label}"),
        "break_even_yield_total": format_quantity(be_total, "qtl"),
        "expected_yield": format_quantity(expected_unit, f"qtl/{unit_label}"),
        "expected_yield_total": format_quantity(expected_total, "qtl"),
        "per_ha_net_profit": format_inr(crop_part["per_hectare"]["net_profit"], money_format),
        "per_unit_net_profit": format_inr(crop_part["per_unit"]["net_profit"], money_format),
        "residue_feed_saving": format_inr(synergy["residue_feed_saving"], money_format),
        "manure_fertilizer_saving": format_inr(synergy["manure_fertilizer_saving"], money_format),
        "synergy_total": format_inr(synergy_total, money_format),
        "crop_net_profit": format_inr(crop_net, money_format),
        "animal_net_profit": format_inr(animal_net, money_format),
        "animal_monthly_profit": format_inr(animal["monthly_net_profit"] if animal else 0.0,
                                            money_format),
        "combined_net_profit": format_inr(combined_net, money_format),
        "combined_revenue": format_inr(combined_revenue, money_format),
        "combined_cost": format_inr(combined_cost, money_format),
        "combined_roi_pct": format_pct(combined_roi),
    }

    return {
        "crop": chosen,
        "previous_crop": (previous_crop or "").strip() or None,
        "area": {
            "unit": area_unit,
            "plot_size": _r(plot_size, 4),
            "hectares": round(area_hectares, 6),
            "units_per_ha": AREAS_PER_HECTARE[area_unit],
            "label": f"{format_quantity(plot_size, unit_label, 2).replace('.00', '')}",
        },
        "money_format": money_format,
        "crop_economics": crop_part,
        "animal": animal,
        "synergy": synergy,
        "combined": {
            "crop_net_profit": _r(crop_net),
            "animal_net_profit": _r(animal_net),
            "synergy_savings": _r(synergy_total),
            "total_net_profit": _r(combined_net),
            "total_revenue": _r(combined_revenue),
            "total_cost": _r(combined_cost),
            "roi_pct": _r(combined_roi, 1),
            "has_animal": animal is not None,
        },
        "formatted": formatted,
        "notes": {
            "cost_split": "Share of input cost: " + ", ".join(
                f"{head} {COST_SPLIT.get(crop_part['category'], DEFAULT_COST_SPLIT)[head] * 100:.0f}%"
                for head in COST_HEADS
            ) + ".",
            "synergy": (
                "Synergy savings: crop residue displaces bought feed and livestock "
                "manure displaces fertilizer NPK, each capped at the matching bill."
            ),
            "scope": SUMMARY_NOTE,
        },
    }
