"""Round 12: three-season crop rotation planner (Kharif → Rabi → Zaid).

Given the crop grown last season and the current soil / rainfall readings,
the planner returns a three-step rotation for the coming crop year:

* a rules dictionary covers common Indian rotations — rice → green gram /
  mustard, maize → chickpea, cotton → wheat, sugarcane → pulses, groundnut →
  sorghum and others,
* pulses, fruits, plantations and unknown / custom crops fall back to
  category rules or a nitrogen-fixing legume rotation,
* every season carries its soil benefits, estimated input saving (%), water
  load (low / medium / high) and an ``apply`` payload the dashboard uses for
  its "Click to Apply" button (previous crop + N, P, K, pH, rainfall and
  irrigation targets for that season).

Water-stressed rainfall swaps thirsty crops for low-water alternatives, and
pH / nutrient readings add amendment notes.
"""

from __future__ import annotations

import math
from typing import Any

from .economics import CROP_PROFILES

SEASON_ORDER = ("kharif", "rabi", "zaid")
SEASONS: dict[str, dict[str, Any]] = {
    "kharif": {"label": "Kharif", "months": "Jun – Oct", "rainfall": 200.0},
    "rabi": {"label": "Rabi", "months": "Oct – Mar", "rainfall": 75.0},
    "zaid": {"label": "Zaid", "months": "Mar – Jun", "rainfall": 45.0},
}

LEGUMES = frozenset({
    "chickpea", "kidneybeans", "pigeonpeas", "mothbeans", "mungbean",
    "blackgram", "lentil", "groundnut",
})

# Crops the rotation planner knows beyond the 22-crop ML model. They are
# rotation-only labels: they can be picked as Previous crop and appear in
# plans, but never enter the classifier or ranking.
ROTATION_CROPS: dict[str, dict[str, Any]] = {
    "wheat": {
        "label": "Wheat", "category": "cereal", "water_need_mm": 450.0,
        "duration_days": 120, "cost_inr_ha": 26000.0, "base_saving": 8,
        "benefits": ["residue_biomass", "pest_cycle_break"],
    },
    "mustard": {
        "label": "Mustard", "category": "oilseed", "water_need_mm": 350.0,
        "duration_days": 110, "cost_inr_ha": 20000.0, "base_saving": 12,
        "benefits": ["deep_root_moisture", "pest_cycle_break"],
    },
    "sugarcane": {
        "label": "Sugarcane", "category": "cereal", "water_need_mm": 1800.0,
        "duration_days": 330, "cost_inr_ha": 85000.0, "base_saving": 4,
        "benefits": ["deep_root_moisture"],
    },
    "sorghum": {
        "label": "Sorghum (Jowar)", "category": "cereal", "water_need_mm": 400.0,
        "duration_days": 100, "cost_inr_ha": 16000.0, "base_saving": 10,
        "benefits": ["deep_root_moisture", "pest_cycle_break", "residue_biomass"],
    },
    "groundnut": {
        "label": "Groundnut", "category": "pulse", "water_need_mm": 550.0,
        "duration_days": 110, "cost_inr_ha": 32000.0, "base_saving": 18,
        "benefits": ["nitrogen_fixation", "pest_cycle_break"],
    },
}
EXTRA_PREV_CROPS = tuple(ROTATION_CROPS)

CROP_LABELS: dict[str, str] = {
    "rice": "Rice",
    "maize": "Maize",
    "chickpea": "Chickpea",
    "kidneybeans": "Kidney beans",
    "pigeonpeas": "Pigeon peas",
    "mothbeans": "Moth beans",
    "mungbean": "Green gram (moong)",
    "blackgram": "Black gram",
    "lentil": "Lentil",
    "pomegranate": "Pomegranate",
    "banana": "Banana",
    "mango": "Mango",
    "grapes": "Grapes",
    "watermelon": "Watermelon",
    "muskmelon": "Muskmelon",
    "apple": "Apple",
    "orange": "Orange",
    "papaya": "Papaya",
    "coconut": "Coconut",
    "cotton": "Cotton",
    "jute": "Jute",
    "coffee": "Coffee",
    "wheat": "Wheat",
    "mustard": "Mustard",
    "sugarcane": "Sugarcane",
    "sorghum": "Sorghum (Jowar)",
    "groundnut": "Groundnut",
}

BENEFIT_LABELS: dict[str, str] = {
    "nitrogen_fixation": "+Nitrogen fixation",
    "pest_cycle_break": "Breaks pest cycle",
    "deep_root_moisture": "Deep roots use residual moisture",
    "organic_matter": "Builds organic matter",
    "residue_biomass": "Returns crop residue",
}

BASE_SAVING_BY_CATEGORY: dict[str, int] = {
    "pulse": 22, "cereal": 5, "oilseed": 12, "fruit": 6, "plantation": 6, "fibre": 5,
}
CROP_BASE_SAVING: dict[str, int] = {
    "rice": 4, "maize": 5, "jute": 5, "cotton": 5, "wheat": 8, "mustard": 12,
    "sugarcane": 4, "sorghum": 10, "groundnut": 18, "watermelon": 8, "muskmelon": 8,
    "mungbean": 24, "chickpea": 22, "lentil": 20, "mothbeans": 22, "blackgram": 22,
    "pigeonpeas": 20, "kidneybeans": 18,
}

CATEGORY_BENEFITS: dict[str, list[str]] = {
    "pulse": ["nitrogen_fixation", "pest_cycle_break"],
    "cereal": ["pest_cycle_break", "residue_biomass"],
    "oilseed": ["deep_root_moisture", "pest_cycle_break"],
    "fruit": ["organic_matter", "deep_root_moisture"],
    "plantation": ["organic_matter", "deep_root_moisture"],
    "fibre": ["deep_root_moisture", "pest_cycle_break"],
}
CROP_BENEFITS: dict[str, list[str]] = {
    "rice": ["pest_cycle_break", "residue_biomass"],
    "maize": ["pest_cycle_break", "residue_biomass"],
    "wheat": ["residue_biomass", "pest_cycle_break"],
    "mustard": ["deep_root_moisture", "pest_cycle_break"],
    "sorghum": ["deep_root_moisture", "pest_cycle_break", "residue_biomass"],
    "sugarcane": ["deep_root_moisture"],
    "chickpea": ["nitrogen_fixation", "deep_root_moisture"],
    "mothbeans": ["nitrogen_fixation", "deep_root_moisture"],
    "mungbean": ["nitrogen_fixation", "pest_cycle_break"],
    "blackgram": ["nitrogen_fixation", "pest_cycle_break"],
    "lentil": ["nitrogen_fixation", "pest_cycle_break"],
    "pigeonpeas": ["nitrogen_fixation", "deep_root_moisture"],
    "kidneybeans": ["nitrogen_fixation", "pest_cycle_break"],
    "groundnut": ["nitrogen_fixation", "pest_cycle_break"],
    "watermelon": ["pest_cycle_break", "organic_matter"],
    "muskmelon": ["pest_cycle_break", "organic_matter"],
}

# Curated rotations: previous crop -> (Kharif, Rabi, Zaid). Common Indian
# rotations named in the brief:
#   rice      -> green gram (mungbean) and mustard
#   maize     -> chickpea
#   cotton    -> wheat
#   sugarcane -> pulses (lentil + green gram)
#   groundnut -> sorghum
ROTATION_RULES: dict[str, tuple[str, str, str]] = {
    "rice": ("mungbean", "mustard", "watermelon"),
    "maize": ("mungbean", "chickpea", "watermelon"),
    "cotton": ("maize", "wheat", "mungbean"),
    "sugarcane": ("maize", "lentil", "mungbean"),
    "groundnut": ("sorghum", "chickpea", "mungbean"),
    "wheat": ("mungbean", "mustard", "muskmelon"),
    "mustard": ("mungbean", "wheat", "muskmelon"),
    "sorghum": ("mungbean", "wheat", "muskmelon"),
    "jute": ("rice", "mustard", "mungbean"),
}

CATEGORY_ROTATIONS: dict[str, tuple[str, str, str]] = {
    "pulse": ("maize", "mustard", "watermelon"),
    "cereal": ("mungbean", "mustard", "watermelon"),
    "oilseed": ("mungbean", "chickpea", "watermelon"),
    "fruit": ("mungbean", "chickpea", "muskmelon"),
    "plantation": ("mungbean", "chickpea", "muskmelon"),
    "fibre": ("maize", "wheat", "mungbean"),
}

# Nitrogen-fixing legume fallback used for custom or unknown previous crops.
LEGUME_FALLBACK: tuple[str, str, str] = ("mungbean", "chickpea", "mothbeans")
LEGUME_FALLBACK_SWAPS: dict[str, tuple[int, str]] = {
    "mungbean": (0, "blackgram"),
    "chickpea": (1, "lentil"),
    "mothbeans": (2, "mungbean"),
    "blackgram": (0, "mungbean"),
    "lentil": (1, "chickpea"),
    "kidneybeans": (0, "mungbean"),
    "pigeonpeas": (2, "mothbeans"),
}

# Low-rainfall swaps (rainfall < 80 mm/month) replace thirsty crops.
LOW_WATER_SWAP: dict[str, str] = {
    "rice": "maize",
    "banana": "mungbean",
    "sugarcane": "maize",
    "coconut": "mungbean",
    "papaya": "mungbean",
    "watermelon": "mothbeans",
    "muskmelon": "mothbeans",
}
SEASON_FALLBACK_CROPS: dict[str, tuple[str, ...]] = {
    "kharif": ("mungbean", "maize", "sorghum"),
    "rabi": ("chickpea", "mustard", "lentil"),
    "zaid": ("mothbeans", "mungbean", "watermelon"),
}
# Under low rainfall any plan crop needing more than this is swapped out
# (watermelon/muskmelon → mothbeans, rice → maize, etc.).
LOW_WATER_LIMIT_MM = 500.0
LOW_RAIN_THRESHOLD = 80.0

# Soil / season slider targets used by "Click to Apply".
SOIL_TARGETS: dict[str, dict[str, float]] = {
    "cereal": {"N": 110.0, "P": 50.0, "K": 45.0, "ph": 6.6},
    "pulse": {"N": 45.0, "P": 55.0, "K": 40.0, "ph": 7.0},
    "oilseed": {"N": 70.0, "P": 50.0, "K": 45.0, "ph": 6.8},
    "fruit": {"N": 80.0, "P": 55.0, "K": 90.0, "ph": 6.5},
    "fibre": {"N": 90.0, "P": 50.0, "K": 55.0, "ph": 7.0},
    "plantation": {"N": 90.0, "P": 50.0, "K": 100.0, "ph": 6.3},
}
DEFAULT_SOIL_TARGET = {"N": 80.0, "P": 48.0, "K": 48.0, "ph": 6.7}
CROP_SOIL_OVERRIDES: dict[str, dict[str, float]] = {
    "rice": {"N": 100.0, "P": 45.0, "K": 45.0, "ph": 6.5},
    "maize": {"N": 110.0, "P": 50.0, "K": 45.0, "ph": 6.5},
    "wheat": {"N": 105.0, "P": 50.0, "K": 45.0, "ph": 6.8},
    "chickpea": {"N": 40.0, "P": 55.0, "K": 40.0, "ph": 7.2},
    "mustard": {"N": 70.0, "P": 50.0, "K": 45.0, "ph": 6.8},
    "lentil": {"N": 40.0, "P": 50.0, "K": 40.0, "ph": 7.0},
    "mungbean": {"N": 40.0, "P": 50.0, "K": 40.0, "ph": 7.0},
    "blackgram": {"N": 40.0, "P": 50.0, "K": 40.0, "ph": 7.0},
    "mothbeans": {"N": 35.0, "P": 45.0, "K": 40.0, "ph": 7.0},
    "pigeonpeas": {"N": 40.0, "P": 50.0, "K": 45.0, "ph": 6.8},
    "kidneybeans": {"N": 45.0, "P": 55.0, "K": 45.0, "ph": 6.8},
    "watermelon": {"N": 70.0, "P": 50.0, "K": 70.0, "ph": 6.5},
    "muskmelon": {"N": 70.0, "P": 50.0, "K": 70.0, "ph": 6.5},
    "sorghum": {"N": 80.0, "P": 45.0, "K": 45.0, "ph": 6.6},
    "cotton": {"N": 90.0, "P": 50.0, "K": 55.0, "ph": 7.0},
    "groundnut": {"N": 30.0, "P": 50.0, "K": 50.0, "ph": 6.5},
    "jute": {"N": 90.0, "P": 45.0, "K": 45.0, "ph": 6.5},
    "sugarcane": {"N": 120.0, "P": 55.0, "K": 60.0, "ph": 6.5},
    "banana": {"N": 110.0, "P": 55.0, "K": 100.0, "ph": 6.5},
}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _num(value: Any, default: float = 0.0) -> float:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return default
    return n if math.isfinite(n) else default


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _key(raw: str | None) -> str:
    return " ".join(str(raw or "").strip().lower().split())


def crop_label(name: str) -> str:
    key = _key(name)
    if key in CROP_LABELS:
        return CROP_LABELS[key]
    return " ".join(word.capitalize() for word in key.split()) if key else "None"


def crop_meta(name: str) -> dict[str, Any]:
    """Metadata for a rotation crop (model crops + rotation-only crops)."""
    key = _key(name)
    if key in ROTATION_CROPS:
        extra = ROTATION_CROPS[key]
        return {
            "name": key,
            "label": extra["label"],
            "category": extra["category"],
            "water_need_mm": float(extra["water_need_mm"]),
            "duration_days": int(extra["duration_days"]),
            "cost_inr_ha": float(extra["cost_inr_ha"]),
            "base_saving": int(extra["base_saving"]),
            "benefits": list(extra["benefits"]),
            "known": True,
        }
    profile = CROP_PROFILES.get(key)
    if profile is not None:
        category = profile.category
        benefits = CROP_BENEFITS.get(key, CATEGORY_BENEFITS.get(category, ["pest_cycle_break"]))
        return {
            "name": key,
            "label": crop_label(key),
            "category": category,
            "water_need_mm": float(profile.water_need_mm),
            "duration_days": int(profile.duration_days),
            "cost_inr_ha": float(profile.cost_inr_ha),
            "base_saving": int(CROP_BASE_SAVING.get(key, BASE_SAVING_BY_CATEGORY.get(category, 6))),
            "benefits": list(benefits),
            "known": True,
        }
    return {
        "name": key,
        "label": crop_label(key),
        "category": "unknown",
        "water_need_mm": 0.0,
        "duration_days": 0,
        "cost_inr_ha": 0.0,
        "base_saving": 0,
        "benefits": [],
        "known": False,
    }


def _previous_category(prev_key: str) -> str | None:
    if not prev_key:
        return None
    if prev_key in ROTATION_CROPS:
        return ROTATION_CROPS[prev_key]["category"]
    profile = CROP_PROFILES.get(prev_key)
    return profile.category if profile is not None else None


def water_load_for(water_need_mm: float) -> str:
    if water_need_mm < 450.0:
        return "low"
    if water_need_mm <= 900.0:
        return "medium"
    return "high"


def soil_context(N: float, P: float, K: float, ph: float, rainfall: float) -> dict[str, Any]:
    """Classify current readings and list plain-language advisory notes."""
    n_status = "low" if N < 50 else "high" if N > 110 else "medium"
    p_status = "low" if P < 30 else "high" if P > 70 else "medium"
    k_status = "low" if K < 35 else "high" if K > 90 else "medium"
    ph_status = "acidic" if ph < 6.0 else "alkaline" if ph > 7.8 else "neutral"
    rain_status = "low" if rainfall < LOW_RAIN_THRESHOLD else "high" if rainfall > 200 else "medium"

    notes: list[dict[str, str]] = []
    if n_status == "low":
        notes.append({
            "key": "low_n",
            "text": "Nitrogen is low — the legumes in this plan fix nitrogen and cut fertilizer use.",
        })
    if p_status == "low":
        notes.append({
            "key": "low_p",
            "text": "Phosphorus is low — place DAP/SSP at sowing and recycle livestock manure.",
        })
    if k_status == "low":
        notes.append({
            "key": "low_k",
            "text": "Potassium is low — apply MOP and return crop residue to the field.",
        })
    if ph_status == "acidic":
        notes.append({
            "key": "amendment_lime",
            "text": "Acidic soil — apply lime before the Kharif sowing to lift pH toward 6.5.",
        })
    elif ph_status == "alkaline":
        notes.append({
            "key": "amendment_gypsum",
            "text": "Alkaline soil — add gypsum or organic matter to free up phosphorus.",
        })
    if rain_status == "low":
        notes.append({
            "key": "low_rain",
            "text": "Low rainfall — the plan favours low-water crops and avoids thirsty ones.",
        })
    elif rain_status == "high":
        notes.append({
            "key": "high_rain",
            "text": "High rainfall — use well-drained fields and raised beds for Zaid crops.",
        })
    return {
        "N_status": n_status,
        "P_status": p_status,
        "K_status": k_status,
        "ph_status": ph_status,
        "rainfall_status": rain_status,
        "notes": notes,
    }


def _base_sequence(prev_key: str, prev_category: str | None) -> tuple[list[str], bool]:
    """Return the base (Kharif, Rabi, Zaid) crops and whether fallback rules ran."""
    if prev_key in ROTATION_RULES:
        return list(ROTATION_RULES[prev_key]), False
    if prev_category in CATEGORY_ROTATIONS:
        seq = list(CATEGORY_ROTATIONS[prev_category])
        # Fruit / plantation: avoid repeating a melon that was the previous crop.
        if prev_category in ("fruit", "plantation") and prev_key in ("watermelon", "muskmelon"):
            seq[2] = "mothbeans"
        return seq, False
    seq = list(LEGUME_FALLBACK)
    if prev_key in LEGUME_FALLBACK_SWAPS:
        slot, replacement = LEGUME_FALLBACK_SWAPS[prev_key]
        seq[slot] = replacement
    return seq, True


def _apply_water_swaps(
    seq: list[str], prev_key: str, rainfall: float,
) -> list[str]:
    """Swap thirsty crops for low-water alternatives when rainfall is low."""
    if rainfall >= LOW_RAIN_THRESHOLD:
        return seq
    out = list(seq)
    for i, season in enumerate(SEASON_ORDER):
        meta = crop_meta(out[i])
        if meta["water_need_mm"] <= LOW_WATER_LIMIT_MM:
            continue
        avoid = {prev_key, *out[:i], *out[i + 1:]}
        candidate = LOW_WATER_SWAP.get(meta["name"], "")
        if not candidate or candidate in avoid:
            candidate = next(
                (c for c in SEASON_FALLBACK_CROPS[season]
                 if c not in avoid and crop_meta(c)["water_need_mm"] <= LOW_WATER_LIMIT_MM),
                "",
            )
        if candidate:
            out[i] = candidate
    return out


def _soil_targets(crop: str, category: str) -> dict[str, float]:
    if crop in CROP_SOIL_OVERRIDES:
        return dict(CROP_SOIL_OVERRIDES[crop])
    base = SOIL_TARGETS.get(category, DEFAULT_SOIL_TARGET)
    return dict(base)


def _apply_payload(
    season: str, crop: str, category: str, water_need_mm: float,
    duration_days: int, rainfall: float,
) -> dict[str, Any]:
    """Slider targets applied by the dashboard's 'Click to Apply' button."""
    targets = _soil_targets(crop, category)
    season_rain = SEASONS[season]["rainfall"] + (rainfall - 120.0) * 0.4
    apply_rain = int(round(_clamp(season_rain, 20.0, 300.0)))
    months = max(duration_days, 30) / 30.0
    irrigation_raw = water_need_mm - apply_rain * months
    apply_irrigation = int(round(_clamp(irrigation_raw, 0.0, 600.0) / 10.0) * 10)
    return {
        "previous_crop": crop,
        "N": targets["N"],
        "P": targets["P"],
        "K": targets["K"],
        "ph": round(targets["ph"], 2),
        "rainfall": apply_rain,
        "irrigation_mm": apply_irrigation,
    }


def build_rotation_plan(
    *,
    previous_crop: str | None = None,
    N: float = 90.0,
    P: float = 42.0,
    K: float = 43.0,
    ph: float = 6.5,
    rainfall: float = 120.0,
    irrigation_mm: float = 0.0,
) -> dict[str, Any]:
    """Build the 3-season Kharif → Rabi → Zaid rotation plan."""
    N = _clamp(_num(N, 90.0), 0.0, 300.0)
    P = _clamp(_num(P, 42.0), 0.0, 300.0)
    K = _clamp(_num(K, 43.0), 0.0, 400.0)
    ph = _clamp(_num(ph, 6.5), 0.0, 14.0)
    rainfall = _clamp(_num(rainfall, 120.0), 0.0, 3000.0)
    irrigation_mm = _clamp(_num(irrigation_mm, 0.0), 0.0, 2000.0)

    prev_raw = str(previous_crop or "").strip()
    prev_key = _key(prev_raw)
    prev_category = _previous_category(prev_key)
    prev_known = bool(prev_key) and prev_category is not None
    prev_label = crop_label(prev_key) if prev_key else "None"

    seq, fallback_used = _base_sequence(prev_key, prev_category)
    seq = _apply_water_swaps(seq, prev_key, rainfall)
    ctx = soil_context(N, P, K, ph, rainfall)
    low_rain = rainfall < LOW_RAIN_THRESHOLD

    seasons: list[dict[str, Any]] = []
    total_saving = 0.0
    legume_count = 0
    load_rank = {"low": 0, "medium": 1, "high": 2}

    for index, season in enumerate(SEASON_ORDER):
        crop = seq[index]
        meta = crop_meta(crop)
        is_legume = crop in LEGUMES or meta["category"] == "pulse"
        benefits = list(meta["benefits"])
        if not prev_known:
            # Custom / unknown previous crop: lead with the legume rationale.
            if is_legume and "nitrogen_fixation" not in benefits:
                benefits.insert(0, "nitrogen_fixation")

        saving = float(meta["base_saving"])
        if is_legume and prev_category != "pulse":
            saving += 6.0
        if is_legume and ctx["N_status"] == "low":
            saving += 4.0
        if prev_category == "pulse" and not is_legume:
            saving += 3.0
        repeated = bool(prev_key) and crop == prev_key
        if repeated:
            saving -= 8.0
            benefits = [b for b in benefits if b != "pest_cycle_break"]
        saving_pct = int(round(_clamp(saving, 0.0, 35.0)))

        water_load = water_load_for(meta["water_need_mm"])
        if low_rain and meta["water_need_mm"] > LOW_WATER_LIMIT_MM:
            # Should have been swapped; keep the label honest if no swap existed.
            water_load = "high"
        season_meta = SEASONS[season]
        benefit_items = [
            {"key": key, "label": BENEFIT_LABELS.get(key, key)} for key in benefits
        ]
        lead_benefit = benefit_items[0]["label"] if benefit_items else "improves soil health"
        why = (
            f"After {prev_label}, {meta['label']} {lead_benefit.lower()} and cuts input use "
            f"by about {saving_pct}%."
        )
        if repeated:
            why = (
                f"Repeating {meta['label']} loses its rotation benefit; let the soil recover "
                f"before sowing it again."
            )

        seasons.append({
            "season": season,
            "season_label": season_meta["label"],
            "months": season_meta["months"],
            "crop": crop,
            "crop_label": meta["label"],
            "category": meta["category"],
            "is_legume": bool(is_legume),
            "recommended_next": index == 0,
            "water_need_mm": round(meta["water_need_mm"], 1),
            "duration_days": meta["duration_days"],
            "water_load": water_load,
            "water_load_label": water_load.capitalize(),
            "input_saving_pct": saving_pct,
            "soil_benefits": benefit_items,
            "why": why,
            "repeated": repeated,
            "apply": _apply_payload(
                season, crop, meta["category"], meta["water_need_mm"],
                meta["duration_days"], rainfall,
            ),
        })
        total_saving += saving_pct
        if is_legume:
            legume_count += 1

    avg_saving = round(total_saving / len(seasons), 1)
    overall_load = max((s["water_load"] for s in seasons), key=lambda x: load_rank[x])
    next_crop = seasons[0]
    if prev_key:
        headline = (
            f"After {prev_label}, sow {next_crop['crop_label']} next, then "
            f"{seasons[1]['crop_label']} and {seasons[2]['crop_label']}."
        )
    else:
        headline = (
            "No previous crop set — starting with a nitrogen-fixing legume rotation: "
            f"{seasons[0]['crop_label']}, {seasons[1]['crop_label']} and "
            f"{seasons[2]['crop_label']}."
        )
    if fallback_used and prev_key:
        headline = "Nitrogen-fixing legume fallback: " + headline

    return {
        "previous_crop": prev_key or None,
        "previous_label": prev_label,
        "previous_category": prev_category,
        "previous_known": prev_known,
        "fallback_used": fallback_used,
        "seasons": seasons,
        "next_crop": {
            "season": next_crop["season"],
            "season_label": next_crop["season_label"],
            "crop": next_crop["crop"],
            "crop_label": next_crop["crop_label"],
            "input_saving_pct": next_crop["input_saving_pct"],
            "water_load": next_crop["water_load"],
            "soil_benefits": next_crop["soil_benefits"],
            "why": next_crop["why"],
        },
        "summary": {
            "headline": headline,
            "legume_count": legume_count,
            "average_input_saving_pct": avg_saving,
            "water_load": overall_load,
            "total_input_saving_pct": int(round(total_saving)),
        },
        "context": {
            "N": round(N, 2),
            "P": round(P, 2),
            "K": round(K, 2),
            "ph": round(ph, 2),
            "rainfall": round(rainfall, 2),
            "irrigation_mm": round(irrigation_mm, 2),
            **ctx,
        },
        "rules": {
            "source": "legume_fallback" if fallback_used else (
                "curated" if prev_key in ROTATION_RULES else "category"
            ),
            "extra_crops": list(EXTRA_PREV_CROPS),
        },
    }
