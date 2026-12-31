"""Livestock planner for CropWise (round 10).

A small, deterministic, data-driven model for three Indian livestock options:
dairy cows/buffalo, layer poultry and meat goats. Given the herd, shed size,
daily feed budget, water supply and ambient temperature it estimates:

* yield (milk / eggs / live-weight gain),
* the daily feed ration (ingredients, quantities and cost),
* a vaccination / deworming timeline,
* monthly net profit, plus plain-language alerts when a resource is short.

All money values are Indian rupees (₹) for the whole herd unless stated.
"""

from __future__ import annotations

import re
from typing import Any

DAYS_PER_MONTH = 30

# Feed-budget ratios at or above these thresholds label the ration status.
FEED_ADEQUATE_RATIO = 1.0
FEED_TIGHT_RATIO = 0.85

# Under-feeding sets a floor on yield and adds a small health / recovery cost.
FEED_FLOOR = 0.25
DEFICIT_SURCHARGE_RATE = 0.5

ANIMAL_PROFILES: dict[str, dict[str, Any]] = {
    "cow_buffalo": {
        "label": "Cow / Buffalo",
        "yield_metric": "milk",
        "yield_label": "Milk",
        "yield_unit": "L",
        "base_yield_per_day": 8.0,       # litres per animal per day
        "price_per_unit": 36.0,          # ₹ per litre
        "byproduct_per_month": 300.0,    # manure / compost per animal
        "water_per_animal_day": 90.0,    # drinking + washing, litres
        "space_per_animal": 35.0,        # covered + open, sq ft
        "temp_min": 10.0,
        "temp_max": 28.0,
        "heat_slope": 0.015,
        "cold_slope": 0.008,
        "max_heat_loss": 0.25,
        "max_cold_loss": 0.15,
        "other_cost_per_month": {
            "labour": 450.0,
            "vet_breeding": 300.0,
            "utilities_shed": 220.0,
            "misc": 130.0,
        },
        "feed_items": [
            {"key": "feed_green", "name": "Green fodder", "per_animal_kg": 12.0, "unit_cost": 2.2},
            {"key": "feed_dry", "name": "Dry fodder", "per_animal_kg": 3.0, "unit_cost": 6.0},
            {"key": "feed_concentrate", "name": "Concentrate feed", "per_animal_kg": 3.6, "unit_cost": 30.0},
            {"key": "feed_mineral", "name": "Mineral mixture & salt", "per_animal_kg": 0.1, "unit_cost": 80.0},
        ],
        "vaccines": [
            {"key": "vax_fmd_1", "name": "FMD (Foot & Mouth Disease)", "day": 0,
             "note": "Primary dose at intake; booster after 21–30 days."},
            {"key": "vax_hs", "name": "HS (Haemorrhagic Septicaemia)", "day": 7,
             "note": "Annual dose, ideally 2–3 weeks before the monsoon."},
            {"key": "vax_bq", "name": "BQ (Black Quarter)", "day": 14,
             "note": "Annual dose for cattle housed on pasture."},
            {"key": "vax_fmd_2", "name": "FMD booster", "day": 21,
             "note": "Second dose; repeat every 6 months."},
            {"key": "vax_bruc", "name": "Brucellosis", "day": 30,
             "note": "Single dose for heifers aged 4–8 months."},
            {"key": "vax_annual", "name": "Annual FMD + HS + BQ", "day": 180,
             "note": "FMD every 6 months; HS and BQ once a year."},
        ],
    },
    "poultry": {
        "label": "Poultry",
        "yield_metric": "eggs",
        "yield_label": "Eggs",
        "yield_unit": "eggs",
        "base_yield_per_day": 0.85,      # eggs per layer per day
        "price_per_unit": 7.0,           # ₹ per egg
        "byproduct_per_month": 4.0,      # manure per bird
        "water_per_animal_day": 0.3,     # litres per bird
        "space_per_animal": 3.0,         # deep-litter sq ft per bird
        "temp_min": 18.0,
        "temp_max": 28.0,
        "heat_slope": 0.02,
        "cold_slope": 0.01,
        "max_heat_loss": 0.3,
        "max_cold_loss": 0.2,
        "other_cost_per_month": {
            "labour": 6.0,
            "vet_health": 4.0,
            "utilities_litter": 6.0,
            "misc": 4.0,
        },
        "feed_items": [
            {"key": "feed_mash", "name": "Layer mash", "per_animal_kg": 0.115, "unit_cost": 34.0},
            {"key": "feed_grit", "name": "Grit & calcium", "per_animal_kg": 0.005, "unit_cost": 20.0},
        ],
        "vaccines": [
            {"key": "vax_marek", "name": "Marek's disease", "day": 0,
             "note": "Given to day-old chicks at the hatchery."},
            {"key": "vax_rdv_1", "name": "Ranikhet (RDV F1)", "day": 7,
             "note": "First dose by eye or nostril drop."},
            {"key": "vax_ibd", "name": "IBD (Gumboro)", "day": 14,
             "note": "Drinking-water route; repeat on day 21 in outbreak areas."},
            {"key": "vax_rdv_2", "name": "Ranikhet (RDV F1) booster", "day": 28,
             "note": "Booster dose three weeks after the first."},
            {"key": "vax_lasota", "name": "Lasota (ND)", "day": 42,
             "note": "Drinking-water booster; repeat every 2–3 months."},
            {"key": "vax_deworm_1", "name": "Deworming", "day": 60,
             "note": "Repeat every 6–8 weeks as advised by a vet."},
        ],
    },
    "goat": {
        "label": "Goat",
        "yield_metric": "weight_gain",
        "yield_label": "Live weight gain",
        "yield_unit": "kg",
        "base_yield_per_day": 0.11,      # kg live-weight gain per goat per day
        "price_per_unit": 260.0,         # ₹ per kg live weight
        "byproduct_per_month": 12.0,     # manure per goat
        "water_per_animal_day": 5.0,     # litres per goat
        "space_per_animal": 10.0,        # sq ft per goat (covered + open)
        "temp_min": 15.0,
        "temp_max": 30.0,
        "heat_slope": 0.015,
        "cold_slope": 0.008,
        "max_heat_loss": 0.22,
        "max_cold_loss": 0.15,
        "other_cost_per_month": {
            "labour": 40.0,
            "vet_deworming": 25.0,
            "shed_bedding": 25.0,
            "misc": 15.0,
        },
        "feed_items": [
            {"key": "feed_green", "name": "Green fodder", "per_animal_kg": 1.2, "unit_cost": 2.5},
            {"key": "feed_concentrate", "name": "Concentrate feed", "per_animal_kg": 0.4, "unit_cost": 28.0},
            {"key": "feed_mineral", "name": "Mineral mixture", "per_animal_kg": 0.02, "unit_cost": 70.0},
        ],
        "vaccines": [
            {"key": "vax_ppr_1", "name": "PPR (Goat plague)", "day": 0,
             "note": "Primary dose; booster after 21 days."},
            {"key": "vax_et", "name": "ET (Enterotoxaemia)", "day": 7,
             "note": "Annual dose before the monsoon."},
            {"key": "vax_gpox", "name": "Goat pox", "day": 14,
             "note": "Annual dose in endemic areas."},
            {"key": "vax_fmd", "name": "FMD", "day": 21,
             "note": "Annual dose for goats kept with cattle."},
            {"key": "vax_ppr_2", "name": "PPR booster", "day": 28,
             "note": "Booster dose; repeat annually."},
            {"key": "vax_deworm_2", "name": "Deworming", "day": 45,
             "note": "Repeat every 3 months."},
        ],
    },
}

ANIMAL_TYPES = tuple(ANIMAL_PROFILES)

# Slider starting points for each livestock type (used by the API when a
# caller omits a field and by the dashboard when switching animal type).
ANIMAL_DEFAULTS: dict[str, dict[str, float | int]] = {
    "cow_buffalo": {
        "herd_size": 4, "shed_area_sqft": 160, "feed_cost_per_day": 650,
        "water_liters": 360, "temperature_c": 26,
    },
    "poultry": {
        "herd_size": 50, "shed_area_sqft": 180, "feed_cost_per_day": 205,
        "water_liters": 18, "temperature_c": 25,
    },
    "goat": {
        "herd_size": 10, "shed_area_sqft": 120, "feed_cost_per_day": 160,
        "water_liters": 50, "temperature_c": 27,
    },
}

ANIMAL_TYPE_ERROR = "Unsupported animal type. Choose cow_buffalo, poultry or goat."

_ALIASES = {
    "cow_buffalo": "cow_buffalo",
    "cowbuffalo": "cow_buffalo",
    "cow": "cow_buffalo",
    "cows": "cow_buffalo",
    "buffalo": "cow_buffalo",
    "buffaloes": "cow_buffalo",
    "cow/buffalo": "cow_buffalo",
    "cow-buffalo": "cow_buffalo",
    "cow buffalo": "cow_buffalo",
    "cow & buffalo": "cow_buffalo",
    "cattle": "cow_buffalo",
    "dairy": "cow_buffalo",
    "poultry": "poultry",
    "layer": "poultry",
    "layers": "poultry",
    "hen": "poultry",
    "hens": "poultry",
    "chicken": "poultry",
    "chickens": "poultry",
    "bird": "poultry",
    "birds": "poultry",
    "goat": "goat",
    "goats": "goat",
}


def normalize_animal_type(value: str | None) -> str | None:
    """Return the canonical animal key for a user-supplied label, or None."""
    if value is None:
        return "cow_buffalo"
    text = " ".join(str(value).strip().lower().replace("_", " ").split())
    if not text:
        return None
    text = text.replace(" / ", "/").replace(" & ", " & ")
    if text in _ALIASES:
        return _ALIASES[text]
    return _ALIASES.get(text.replace(" ", "_"))


def _round(value: float, digits: int = 2) -> float:
    return round(float(value), digits)


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def animal_catalogue() -> list[dict[str, Any]]:
    """Lightweight list of supported livestock types with their defaults."""
    return [
        {
            "type": key,
            "label": profile["label"],
            "yield_metric": profile["yield_metric"],
            "yield_label": profile["yield_label"],
            "yield_unit": profile["yield_unit"],
            "water_per_animal_liters": profile["water_per_animal_day"],
            "space_per_animal_sqft": profile["space_per_animal"],
            "temp_min_c": profile["temp_min"],
            "temp_max_c": profile["temp_max"],
            "defaults": {**ANIMAL_DEFAULTS[key]},
        }
        for key, profile in ANIMAL_PROFILES.items()
    ]


def recommend_animals(
    animal_type: str = "cow_buffalo",
    herd_size: int = 4,
    shed_area_sqft: float = 160.0,
    feed_cost_per_day: float = 640.0,
    water_liters: float = 360.0,
    temperature_c: float = 26.0,
) -> dict[str, Any]:
    """Build yield, feed ration, vaccination timeline and profit estimates."""
    animal = normalize_animal_type(animal_type)
    if animal is None:
        raise ValueError(ANIMAL_TYPE_ERROR)
    profile = ANIMAL_PROFILES[animal]

    herd = max(1, int(herd_size))
    shed = max(0.0, float(shed_area_sqft))
    budget = max(0.0, float(feed_cost_per_day))
    water_available = max(0.0, float(water_liters))
    temp = float(temperature_c)

    # ---- Feed ration (balanced requirement, then scaled down to budget) ----
    items: list[dict[str, Any]] = []
    required_per_animal = 0.0
    required_kg_per_animal = 0.0
    for item in profile["feed_items"]:
        per_animal_cost = item["per_animal_kg"] * item["unit_cost"]
        required_per_animal += per_animal_cost
        required_kg_per_animal += item["per_animal_kg"]
        items.append({**item, "required_cost": per_animal_cost})

    required_daily = required_per_animal * herd
    budget_ratio = budget / required_daily if required_daily > 0 else 1.0
    feed_scale = _clamp(budget_ratio, 0.0, 1.0)
    spend_daily = min(budget, required_daily)
    if budget_ratio >= FEED_ADEQUATE_RATIO:
        feed_status = "adequate"
    elif budget_ratio >= FEED_TIGHT_RATIO:
        feed_status = "tight"
    else:
        feed_status = "deficit"

    feed_factor = FEED_FLOOR + (1.0 - FEED_FLOOR) * feed_scale

    ration_items = []
    for item in items:
        qty = item["per_animal_kg"] * feed_scale
        cost = item["required_cost"] * feed_scale * herd
        ration_items.append({
            "key": item["key"],
            "name": item["name"],
            "per_animal_kg": _round(qty, 3),
            "total_kg": _round(qty * herd, 2),
            "unit_cost": item["unit_cost"],
            "daily_cost": _round(cost, 2),
            "share": _round(cost / spend_daily, 4) if spend_daily > 0 else 0.0,
        })

    # ---- Water, space and temperature factors ----
    water_need = profile["water_per_animal_day"] * herd
    water_ratio = water_available / water_need if water_need > 0 else 1.0
    water_factor = 1.0 if water_ratio >= 1 else 0.7 + 0.3 * water_ratio

    space_need = profile["space_per_animal"] * herd
    space_ratio = shed / space_need if space_need > 0 else 1.0
    shed_factor = 1.0 if space_ratio >= 1 else 0.78 + 0.22 * space_ratio

    temp_min = profile["temp_min"]
    temp_max = profile["temp_max"]
    if temp > temp_max:
        temp_loss = min(profile["max_heat_loss"], profile["heat_slope"] * (temp - temp_max))
        temp_factor = 1.0 - temp_loss
    elif temp < temp_min:
        temp_loss = min(profile["max_cold_loss"], profile["cold_slope"] * (temp_min - temp))
        temp_factor = 1.0 - temp_loss
    else:
        temp_factor = 1.0

    efficiency = feed_factor * water_factor * shed_factor * temp_factor

    # ---- Yield and revenue ----
    base = profile["base_yield_per_day"]
    yield_per_animal = base * efficiency
    yield_daily_total = yield_per_animal * herd
    yield_monthly_total = yield_daily_total * DAYS_PER_MONTH
    price = profile["price_per_unit"]
    yield_revenue = yield_monthly_total * price
    byproduct = profile["byproduct_per_month"] * herd
    monthly_revenue = yield_revenue + byproduct

    # ---- Costs and net profit ----
    base_other_per_animal = sum(profile["other_cost_per_month"].values())
    deficit_per_animal = max(0.0, required_per_animal - spend_daily / herd)
    surcharge_per_animal = deficit_per_animal * DEFICIT_SURCHARGE_RATE * DAYS_PER_MONTH
    monthly_feed_cost = spend_daily * DAYS_PER_MONTH
    monthly_other_cost = (base_other_per_animal + surcharge_per_animal) * herd
    net_monthly = monthly_revenue - monthly_feed_cost - monthly_other_cost
    margin_pct = (net_monthly / monthly_revenue * 100.0) if monthly_revenue > 0 else 0.0

    # ---- Alerts (keys + numeric params so the UI can localise them) ----
    alerts: list[dict[str, Any]] = []
    if feed_status != "adequate":
        alerts.append({
            "level": "warn",
            "key": "feed_deficit",
            "params": {
                "pct": int(round(budget_ratio * 100)),
                "loss": int(round((1.0 - feed_factor) * 100)),
            },
        })
    elif budget - required_daily > 0.5:
        alerts.append({
            "level": "info",
            "key": "feed_surplus",
            "params": {"amount": _round(budget - required_daily, 2)},
        })
    if water_ratio < 1:
        alerts.append({
            "level": "warn",
            "key": "water_short",
            "params": {
                "have": _round(water_available, 1),
                "need": _round(water_need, 1),
                "pct": int(round(water_ratio * 100)),
            },
        })
    if temp > temp_max:
        alerts.append({
            "level": "warn",
            "key": "heat_stress",
            "params": {"temp": _round(temp, 1), "max": _round(temp_max, 1)},
        })
    elif temp < temp_min:
        alerts.append({
            "level": "warn",
            "key": "cold_stress",
            "params": {"temp": _round(temp, 1), "min": _round(temp_min, 1)},
        })
    if space_ratio < 1:
        alerts.append({
            "level": "warn",
            "key": "shed_cramped",
            "params": {
                "have": _round(shed, 1),
                "need": _round(space_need, 1),
            },
        })

    vaccines = [dict(v) for v in profile["vaccines"]]

    return {
        "animal_type": animal,
        "animal_label": profile["label"],
        "input": {
            "animal_type": animal,
            "herd_size": herd,
            "shed_area_sqft": _round(shed, 2),
            "feed_cost_per_day": _round(budget, 2),
            "water_liters": _round(water_available, 2),
            "temperature_c": _round(temp, 2),
        },
        "yield": {
            "metric": profile["yield_metric"],
            "label": profile["yield_label"],
            "unit": profile["yield_unit"],
            "daily_per_animal": _round(yield_per_animal, 2),
            "daily_total": _round(yield_daily_total, 2),
            "monthly_total": _round(yield_monthly_total, 1),
            "potential_daily_per_animal": _round(base, 2),
            "efficiency": _round(efficiency, 3),
            "price_per_unit": price,
            "revenue_per_month": _round(yield_revenue, 2),
            "byproduct_per_month": _round(byproduct, 2),
        },
        "daily_feed_ration": {
            "required_daily_cost": _round(required_daily, 2),
            "budget": _round(budget, 2),
            "budget_ratio": _round(budget_ratio, 3),
            "daily_cost": _round(spend_daily, 2),
            "daily_per_animal_cost": _round(spend_daily / herd, 2),
            "monthly_cost": _round(monthly_feed_cost, 2),
            "total_kg": _round(required_kg_per_animal * feed_scale * herd, 2),
            "per_animal_kg": _round(required_kg_per_animal * feed_scale, 2),
            "scale": _round(feed_scale, 3),
            "status": feed_status,
            "items": ration_items,
            "water": {
                "available_liters": _round(water_available, 2),
                "need_liters": _round(water_need, 2),
                "per_animal_liters": profile["water_per_animal_day"],
                "ratio": _round(water_ratio, 3),
                "status": "ok" if water_ratio >= 1 else "short",
            },
            "space": {
                "available_sqft": _round(shed, 2),
                "required_sqft": _round(space_need, 2),
                "per_animal_sqft": profile["space_per_animal"],
                "ratio": _round(space_ratio, 3),
                "status": "ok" if space_ratio >= 1 else "cramped",
            },
        },
        "vaccines": vaccines,
        "net_profit": {
            "monthly": _round(net_monthly, 2),
            "annual": _round(net_monthly * 12, 2),
            "per_animal_monthly": _round(net_monthly / herd, 2),
            "monthly_revenue": _round(monthly_revenue, 2),
            "monthly_feed_cost": _round(monthly_feed_cost, 2),
            "monthly_other_cost": _round(monthly_other_cost, 2),
            "deficit_surcharge": _round(surcharge_per_animal * herd, 2),
            "margin_pct": _round(margin_pct, 1),
            "feed_share_pct": _round(
                (monthly_feed_cost / monthly_revenue * 100.0) if monthly_revenue > 0 else 0.0, 1
            ),
        },
        "monthly_profit_est": _round(net_monthly, 2),
        "status": "attention" if any(a["level"] == "warn" for a in alerts) else "good",
        "alerts": alerts,
    }


# ---------------------------------------------------------------------------
# Round 11: user-defined animals
# ---------------------------------------------------------------------------
# A custom animal is described by the farmer's own numbers: daily feed cost per
# unit, daily water need, shed space per unit and an expected monthly net profit
# per unit. The planner scales those figures by herd size and by the same
# feed / water / space / temperature efficiency factors used for built-in
# livestock, so shortfalls and heat stress lower the estimate consistently.
CUSTOM_TEMP_MIN = 15.0
CUSTOM_TEMP_MAX = 30.0
CUSTOM_HEAT_SLOPE = 0.015
CUSTOM_COLD_SLOPE = 0.008
CUSTOM_MAX_HEAT_LOSS = 0.22
CUSTOM_MAX_COLD_LOSS = 0.15
CUSTOM_DEFAULT_HERD = 10

_CUSTOM_ANIMAL_RE = re.compile(r"^custom:(\d+)$")


def parse_custom_animal_type(value: str | None) -> int | None:
    """Return the numeric custom-animal id for ``custom:<id>``, else None."""
    if value is None:
        return None
    match = _CUSTOM_ANIMAL_RE.match(str(value).strip().lower())
    return int(match.group(1)) if match else None


def custom_animal_defaults(custom_animal: dict[str, Any]) -> dict[str, float | int]:
    """Starting slider values derived from a custom animal's per-unit figures."""
    herd = CUSTOM_DEFAULT_HERD
    return {
        "herd_size": herd,
        "shed_area_sqft": _round(float(custom_animal["shed_area_per_unit_sqft"]) * herd, 2),
        "feed_cost_per_day": _round(float(custom_animal["daily_feed_cost"]) * herd, 2),
        "water_liters": _round(float(custom_animal["daily_water_l"]) * herd, 2),
        "temperature_c": 26.0,
    }


def recommend_custom_animal(
    custom_animal: dict[str, Any],
    herd_size: int = CUSTOM_DEFAULT_HERD,
    shed_area_sqft: float = 0.0,
    feed_cost_per_day: float = 0.0,
    water_liters: float = 0.0,
    temperature_c: float = 26.0,
) -> dict[str, Any]:
    """Plan a user-defined animal from its feed, water, space and profit inputs."""
    animal_id = int(custom_animal["id"])
    name = str(custom_animal["name"])
    category = str(custom_animal.get("category") or "").strip()
    feed_per_unit = max(0.0, float(custom_animal["daily_feed_cost"]))
    water_per_unit = max(0.0, float(custom_animal["daily_water_l"]))
    space_per_unit = max(0.0, float(custom_animal["shed_area_per_unit_sqft"]))
    est_profit = float(custom_animal["est_monthly_profit_per_unit"])

    herd = max(1, int(herd_size))
    shed = max(0.0, float(shed_area_sqft))
    budget = max(0.0, float(feed_cost_per_day))
    water_available = max(0.0, float(water_liters))
    temp = float(temperature_c)

    # ---- Feed budget vs. requirement ----
    required_per_animal = feed_per_unit
    required_daily = required_per_animal * herd
    budget_ratio = budget / required_daily if required_daily > 0 else 1.0
    feed_scale = _clamp(budget_ratio, 0.0, 1.0)
    spend_daily = min(budget, required_daily)
    if budget_ratio >= FEED_ADEQUATE_RATIO:
        feed_status = "adequate"
    elif budget_ratio >= FEED_TIGHT_RATIO:
        feed_status = "tight"
    else:
        feed_status = "deficit"
    feed_factor = FEED_FLOOR + (1.0 - FEED_FLOOR) * feed_scale

    # ---- Water, space and temperature factors ----
    water_need = water_per_unit * herd
    water_ratio = water_available / water_need if water_need > 0 else 1.0
    water_factor = 1.0 if water_ratio >= 1 else 0.7 + 0.3 * water_ratio

    space_need = space_per_unit * herd
    space_ratio = shed / space_need if space_need > 0 else 1.0
    shed_factor = 1.0 if space_ratio >= 1 else 0.78 + 0.22 * space_ratio

    temp_min, temp_max = CUSTOM_TEMP_MIN, CUSTOM_TEMP_MAX
    if temp > temp_max:
        temp_loss = min(CUSTOM_MAX_HEAT_LOSS, CUSTOM_HEAT_SLOPE * (temp - temp_max))
        temp_factor = 1.0 - temp_loss
    elif temp < temp_min:
        temp_loss = min(CUSTOM_MAX_COLD_LOSS, CUSTOM_COLD_SLOPE * (temp_min - temp))
        temp_factor = 1.0 - temp_loss
    else:
        temp_factor = 1.0

    efficiency = feed_factor * water_factor * shed_factor * temp_factor

    # ---- Profit: the farmer's estimate scaled by efficiency ----
    deficit_per_animal = max(0.0, required_per_animal - spend_daily / herd)
    surcharge_per_animal = deficit_per_animal * DEFICIT_SURCHARGE_RATE * DAYS_PER_MONTH
    monthly_feed_cost = spend_daily * DAYS_PER_MONTH
    monthly_other_cost = 0.0
    deficit_surcharge = surcharge_per_animal * herd
    net_monthly = est_profit * herd * efficiency - deficit_surcharge
    monthly_revenue = net_monthly + monthly_feed_cost
    margin_pct = (net_monthly / monthly_revenue * 100.0) if monthly_revenue > 0 else 0.0

    # ---- Alerts (same keys + params as built-in livestock) ----
    alerts: list[dict[str, Any]] = []
    if feed_status != "adequate":
        alerts.append({
            "level": "warn",
            "key": "feed_deficit",
            "params": {
                "pct": int(round(budget_ratio * 100)),
                "loss": int(round((1.0 - feed_factor) * 100)),
            },
        })
    elif budget - required_daily > 0.5:
        alerts.append({
            "level": "info",
            "key": "feed_surplus",
            "params": {"amount": _round(budget - required_daily, 2)},
        })
    if water_ratio < 1:
        alerts.append({
            "level": "warn",
            "key": "water_short",
            "params": {
                "have": _round(water_available, 1),
                "need": _round(water_need, 1),
                "pct": int(round(water_ratio * 100)),
            },
        })
    if temp > temp_max:
        alerts.append({
            "level": "warn",
            "key": "heat_stress",
            "params": {"temp": _round(temp, 1), "max": _round(temp_max, 1)},
        })
    elif temp < temp_min:
        alerts.append({
            "level": "warn",
            "key": "cold_stress",
            "params": {"temp": _round(temp, 1), "min": _round(temp_min, 1)},
        })
    if space_ratio < 1:
        alerts.append({
            "level": "warn",
            "key": "shed_cramped",
            "params": {
                "have": _round(shed, 1),
                "need": _round(space_need, 1),
            },
        })

    return {
        "animal_type": f"custom:{animal_id}",
        "animal_label": name,
        "custom": True,
        "category": category,
        "input": {
            "animal_type": f"custom:{animal_id}",
            "herd_size": herd,
            "shed_area_sqft": _round(shed, 2),
            "feed_cost_per_day": _round(budget, 2),
            "water_liters": _round(water_available, 2),
            "temperature_c": _round(temp, 2),
        },
        "yield": {
            "metric": "custom",
            "label": category or name,
            "unit": "unit",
            "daily_per_animal": _round(efficiency, 3),
            "daily_total": _round(efficiency * herd, 3),
            "monthly_total": _round(efficiency, 3),
            "potential_daily_per_animal": 1.0,
            "efficiency": _round(efficiency, 3),
            "price_per_unit": _round(est_profit, 2),
            "revenue_per_month": _round(monthly_revenue, 2),
            "byproduct_per_month": 0.0,
        },
        "daily_feed_ration": {
            "required_daily_cost": _round(required_daily, 2),
            "budget": _round(budget, 2),
            "budget_ratio": _round(budget_ratio, 3),
            "daily_cost": _round(spend_daily, 2),
            "daily_per_animal_cost": _round(spend_daily / herd, 2),
            "monthly_cost": _round(monthly_feed_cost, 2),
            "total_kg": 0.0,
            "per_animal_kg": 0.0,
            "scale": _round(feed_scale, 3),
            "status": feed_status,
            "items": [
                {
                    "key": "feed_custom",
                    "name": "Complete feed mix",
                    "per_animal_kg": 0.0,
                    "total_kg": 0.0,
                    "unit_cost": 0.0,
                    "daily_cost": _round(spend_daily, 2),
                    "share": 1.0 if spend_daily > 0 else 0.0,
                    "per_animal_cost": _round(spend_daily / herd, 2),
                }
            ],
            "water": {
                "available_liters": _round(water_available, 2),
                "need_liters": _round(water_need, 2),
                "per_animal_liters": water_per_unit,
                "ratio": _round(water_ratio, 3),
                "status": "ok" if water_ratio >= 1 else "short",
            },
            "space": {
                "available_sqft": _round(shed, 2),
                "required_sqft": _round(space_need, 2),
                "per_animal_sqft": space_per_unit,
                "ratio": _round(space_ratio, 3),
                "status": "ok" if space_ratio >= 1 else "cramped",
            },
        },
        "vaccines": [],
        "net_profit": {
            "monthly": _round(net_monthly, 2),
            "annual": _round(net_monthly * 12, 2),
            "per_animal_monthly": _round(net_monthly / herd, 2),
            "monthly_revenue": _round(monthly_revenue, 2),
            "monthly_feed_cost": _round(monthly_feed_cost, 2),
            "monthly_other_cost": _round(monthly_other_cost, 2),
            "deficit_surcharge": _round(deficit_surcharge, 2),
            "margin_pct": _round(margin_pct, 1),
            "feed_share_pct": _round(
                (monthly_feed_cost / monthly_revenue * 100.0) if monthly_revenue > 0 else 0.0, 1
            ),
            "est_profit_per_unit": _round(est_profit, 2),
        },
        "monthly_profit_est": _round(net_monthly, 2),
        "status": "attention" if any(a["level"] == "warn" for a in alerts) else "good",
        "alerts": alerts,
    }
