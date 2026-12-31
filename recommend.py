"""Recommendation engine.

The classifier answers "will this crop grow here?". The farmer needs
"what should I plant?". Those are different questions, so recommendations
are ranked by **expected value**:

    score = suitability ^ (1 - w) * profit_factor ^ w * rotation_penalty

where ``profit_factor`` is the crop's water- and market-adjusted profit per
hectare relative to the most profitable crop available on this land. At
``w = 0`` the ranking is pure agronomy; at ``w = 1`` it is pure economics.
The default sits in the middle, so a crop has to both grow *and* pay.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

import joblib
import numpy as np
import pandas as pd

from .config import MIN_SUITABILITY, MODEL_PATH, RAW_FEATURES
from .economics import (
    CROP_PROFILES,
    CATEGORY_LABELS,
    adjusted_profit,
    demand_factor,
    get_profile,
    irrigation_gap_mm,
    risk_discount,
    rotation_penalty,
    water_coverage,
)

FEATURE_META = {
    "N": {"label": "Nitrogen", "unit": "kg/ha", "decimals": 0},
    "P": {"label": "Phosphorus", "unit": "kg/ha", "decimals": 0},
    "K": {"label": "Potassium", "unit": "kg/ha", "decimals": 0},
    "temperature": {"label": "Temperature", "unit": "°C", "decimals": 1},
    "humidity": {"label": "Humidity", "unit": "%", "decimals": 1},
    "ph": {"label": "Soil pH", "unit": "", "decimals": 2},
    "rainfall": {"label": "Rainfall", "unit": "mm/month", "decimals": 1},
}

DEFAULT_PROFIT_WEIGHT = 0.5


@dataclass
class Recommendation:
    crop: str
    category: str
    category_label: str
    suitability: float
    score: float
    expected_value: float
    expected_profit: float
    potential_profit: float
    gross_revenue: float
    input_cost: float
    margin_ratio: float
    water_need_mm: float
    seasonal_rainfall_mm: float
    water_coverage: float
    irrigation_gap_mm: float
    duration_days: int
    demand_index: float
    volatility: float
    rotation_penalty: float
    fit: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class SoilDiagnosis:
    fertility_score: float
    fertility_label: str
    ph_status: str
    limiting_nutrient: str
    notes: list[str]

    def as_dict(self) -> dict:
        return asdict(self)


class CropRecommender:
    """Loads the trained artifact and serves ranked recommendations."""

    def __init__(self, model_path=MODEL_PATH):
        bundle = joblib.load(model_path)
        self.pipeline = bundle["pipeline"]
        self.model_name: str = bundle["model_name"]
        self.classes: list[str] = bundle["classes"]
        self.profiles: dict = bundle["profiles"]

    # ------------------------------------------------------------------ #
    # Core inference
    # ------------------------------------------------------------------ #
    def predict_proba(self, soil: dict) -> np.ndarray:
        frame = pd.DataFrame([[float(soil[f]) for f in RAW_FEATURES]], columns=RAW_FEATURES)
        return self.pipeline.predict_proba(frame)[0]

    def recommend(
        self,
        soil: dict,
        top_k: int = 5,
        irrigation_mm: float = 0.0,
        previous_crop: str | None = None,
        market_pressure: float = 0.0,
        profit_weight: float = DEFAULT_PROFIT_WEIGHT,
    ) -> list[Recommendation]:
        profit_weight = float(min(1.0, max(0.0, profit_weight)))
        proba = self.predict_proba(soil)
        rainfall = float(soil["rainfall"])

        # Economics for every crop, so the profit denominator is stable and
        # does not shift depending on which crops happen to pass the gate.
        profits = {
            crop: adjusted_profit(get_profile(crop), rainfall, irrigation_mm, market_pressure)
            for crop in CROP_PROFILES
        }
        max_profit = max(profits.values())

        p_max = float(proba.max())
        gate = max(MIN_SUITABILITY, 0.02 * p_max)

        scored: list[Recommendation] = []
        for crop, suitability in zip(self.classes, proba):
            suitability = float(suitability)
            if suitability < gate or crop not in CROP_PROFILES:
                continue

            profile = get_profile(crop)
            profit = profits[crop]
            profit_factor = max(1e-3, min(1.0, profit / max_profit)) if max_profit > 0 else 1e-3

            coverage = water_coverage(profile, rainfall, irrigation_mm)
            penalty = rotation_penalty(previous_crop, crop, profile.category)

            score = (
                (suitability ** (1.0 - profit_weight))
                * (profit_factor ** profit_weight)
                * penalty
            )

            scored.append(
                Recommendation(
                    crop=crop,
                    category=profile.category,
                    category_label=CATEGORY_LABELS.get(profile.category, profile.category.title()),
                    suitability=round(suitability, 4),
                    score=round(float(score), 4),
                    expected_value=round(float(suitability * profit), 2),
                    expected_profit=round(float(profit), 2),
                    potential_profit=round(float(profile.gross_revenue * demand_factor(profile, market_pressure) * risk_discount(profile) - profile.cost_inr_ha), 2),
                    gross_revenue=round(float(profile.gross_revenue * demand_factor(profile, market_pressure) * risk_discount(profile)), 2),
                    input_cost=round(float(profile.cost_inr_ha), 2),
                    margin_ratio=round(float(profile.margin_ratio), 4),
                    water_need_mm=round(float(profile.water_need_mm), 1),
                    seasonal_rainfall_mm=round(float(rainfall * max(profile.duration_days, 30) / 30.0), 1),
                    water_coverage=round(float(coverage), 4),
                    irrigation_gap_mm=round(float(irrigation_gap_mm(profile, rainfall, irrigation_mm)), 1),
                    duration_days=int(profile.duration_days),
                    demand_index=round(float(profile.demand_index), 3),
                    volatility=round(float(profile.volatility), 3),
                    rotation_penalty=round(float(penalty), 3),
                    fit=self._explain_fit(crop, soil),
                    warnings=self._warnings(profile, coverage, rainfall, irrigation_mm),
                )
            )

        scored.sort(key=lambda r: r.score, reverse=True)
        return scored[:top_k]

    # ------------------------------------------------------------------ #
    # Explainability
    # ------------------------------------------------------------------ #
    def _explain_fit(self, crop: str, soil: dict) -> list[dict]:
        profile = self.profiles.get(crop, {})
        out: list[dict] = []
        for feature in RAW_FEATURES:
            stats = profile.get(feature)
            if not stats:
                continue
            value = float(soil[feature])
            q10, q90 = stats["q10"], stats["q90"]
            lo, hi = stats["min"], stats["max"]

            if q10 <= value <= q90:
                status = "optimal"
            elif lo <= value <= hi:
                status = "acceptable"
            else:
                status = "outside"

            meta = FEATURE_META[feature]
            out.append(
                {
                    "feature": feature,
                    "label": meta["label"],
                    "value": round(value, meta["decimals"]),
                    "preferred_low": round(q10, meta["decimals"]),
                    "preferred_high": round(q90, meta["decimals"]),
                    "unit": meta["unit"],
                    "status": status,
                }
            )
        return out

    def _warnings(self, profile, coverage: float, rainfall: float, irrigation_mm: float) -> list[str]:
        notes: list[str] = []
        if coverage < 0.999:
            gap = irrigation_gap_mm(profile, rainfall, irrigation_mm)
            notes.append(f"Water shortfall of {gap:.0f} mm — budget for supplemental irrigation.")
        if profile.volatility >= 0.28:
            notes.append(f"High price volatility ({profile.volatility:.0%}) — consider staggered selling.")
        if profile.duration_days >= 200:
            notes.append(f"Long {profile.duration_days}-day cycle ties up land and cash flow.")
        if profile.margin_ratio < 0.35:
            notes.append("Thin margin — input costs absorb most of the revenue.")
        return notes

    # ------------------------------------------------------------------ #
    # Soil diagnosis
    # ------------------------------------------------------------------ #
    def diagnose(self, soil: dict) -> SoilDiagnosis:
        n, p, k = float(soil["N"]), float(soil["P"]), float(soil["K"])
        ph = float(soil["ph"])

        fertility = 0.4 * min(1.0, n / 140) + 0.3 * min(1.0, p / 145) + 0.3 * min(1.0, k / 205)
        if fertility >= 0.66:
            fertility_label = "high"
        elif fertility >= 0.4:
            fertility_label = "moderate"
        else:
            fertility_label = "low"

        if ph < 5.5:
            ph_status = "strongly acidic"
        elif ph < 6.0:
            ph_status = "acidic"
        elif ph <= 7.2:
            ph_status = "near neutral"
        elif ph <= 8.0:
            ph_status = "alkaline"
        else:
            ph_status = "strongly alkaline"

        scaled = {"Nitrogen": n / 140, "Phosphorus": p / 145, "Potassium": k / 205}
        limiting = min(scaled, key=scaled.get)

        notes: list[str] = []
        if ph < 5.5:
            notes.append("Acidic soil locks up phosphorus — consider liming before sowing.")
        elif ph > 8.0:
            notes.append("Alkaline soil reduces micronutrient uptake — gypsum or organic matter helps.")
        if scaled[limiting] < 0.35:
            notes.append(f"{limiting} is the limiting nutrient; a targeted dose gives the best return.")
        if max(scaled.values()) - min(scaled.values()) > 0.45:
            notes.append("Nutrient levels are imbalanced — a soil test-guided blend beats a generic NPK dose.")
        if not notes:
            notes.append("Soil chemistry is within a healthy operating range for most field crops.")

        return SoilDiagnosis(
            fertility_score=round(fertility, 4),
            fertility_label=fertility_label,
            ph_status=ph_status,
            limiting_nutrient=limiting,
            notes=notes,
        )
