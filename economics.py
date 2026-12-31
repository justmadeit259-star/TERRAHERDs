"""Economic decision layer.

A crop that agronomically fits the soil is not automatically the crop a
farmer should plant. The problem statement is explicit that farmers lose
money because of *market demand* and *financial* exposure, so every
recommendation is scored on profitability as well as soil suitability.

The figures below are indicative Indian reference values (per hectare,
rainfed/irrigated mixed). They are deliberately kept in one editable table
so a deployment can swap in live mandi (APMC) price feeds without touching
the model.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

SOURCE_NOTE = (
    "Indicative per-hectare economics compiled from public Indian agronomy "
    "and APMC reference ranges. Replace with live mandi feeds for production use."
)


@dataclass(frozen=True)
class CropProfile:
    name: str
    category: str
    yield_qtl_ha: float        # quintals per hectare
    price_inr_qtl: float       # farm-gate price, rupees per quintal
    cost_inr_ha: float         # input cost, rupees per hectare
    water_need_mm: float       # seasonal crop water requirement
    duration_days: int         # crop cycle length
    demand_index: float        # 0..1 market pull
    volatility: float          # 0..1 price volatility

    @property
    def gross_revenue(self) -> float:
        return self.yield_qtl_ha * self.price_inr_qtl

    @property
    def net_profit(self) -> float:
        return self.gross_revenue - self.cost_inr_ha

    @property
    def margin_ratio(self) -> float:
        if self.gross_revenue <= 0:
            return 0.0
        return self.net_profit / self.gross_revenue

    def as_dict(self) -> dict:
        d = asdict(self)
        d.update(
            gross_revenue=round(self.gross_revenue, 2),
            net_profit=round(self.net_profit, 2),
            margin_ratio=round(self.margin_ratio, 4),
        )
        return d


def _p(**kw) -> CropProfile:
    return CropProfile(**kw)


CROP_PROFILES: dict[str, CropProfile] = {
    "rice": _p(name="rice", category="cereal", yield_qtl_ha=55, price_inr_qtl=2200,
               cost_inr_ha=45000, water_need_mm=1200, duration_days=120,
               demand_index=0.95, volatility=0.20),
    "maize": _p(name="maize", category="cereal", yield_qtl_ha=35, price_inr_qtl=1900,
                cost_inr_ha=28000, water_need_mm=500, duration_days=95,
                demand_index=0.82, volatility=0.18),
    "chickpea": _p(name="chickpea", category="pulse", yield_qtl_ha=12, price_inr_qtl=5400,
                   cost_inr_ha=22000, water_need_mm=350, duration_days=105,
                   demand_index=0.78, volatility=0.15),
    "kidneybeans": _p(name="kidneybeans", category="pulse", yield_qtl_ha=10, price_inr_qtl=6000,
                      cost_inr_ha=30000, water_need_mm=400, duration_days=100,
                      demand_index=0.70, volatility=0.22),
    "pigeonpeas": _p(name="pigeonpeas", category="pulse", yield_qtl_ha=10, price_inr_qtl=6500,
                     cost_inr_ha=25000, water_need_mm=400, duration_days=150,
                     demand_index=0.74, volatility=0.17),
    "mothbeans": _p(name="mothbeans", category="pulse", yield_qtl_ha=6, price_inr_qtl=5500,
                    cost_inr_ha=15000, water_need_mm=300, duration_days=75,
                    demand_index=0.52, volatility=0.26),
    "mungbean": _p(name="mungbean", category="pulse", yield_qtl_ha=8, price_inr_qtl=7000,
                   cost_inr_ha=20000, water_need_mm=350, duration_days=70,
                   demand_index=0.76, volatility=0.19),
    "blackgram": _p(name="blackgram", category="pulse", yield_qtl_ha=8, price_inr_qtl=6800,
                    cost_inr_ha=20000, water_need_mm=350, duration_days=75,
                    demand_index=0.68, volatility=0.20),
    "lentil": _p(name="lentil", category="pulse", yield_qtl_ha=10, price_inr_qtl=5800,
                 cost_inr_ha=22000, water_need_mm=350, duration_days=110,
                 demand_index=0.72, volatility=0.16),
    "pomegranate": _p(name="pomegranate", category="fruit", yield_qtl_ha=80, price_inr_qtl=8000,
                      cost_inr_ha=120000, water_need_mm=700, duration_days=180,
                      demand_index=0.80, volatility=0.25),
    "banana": _p(name="banana", category="fruit", yield_qtl_ha=300, price_inr_qtl=1500,
                 cost_inr_ha=180000, water_need_mm=1400, duration_days=300,
                 demand_index=0.85, volatility=0.21),
    "mango": _p(name="mango", category="fruit", yield_qtl_ha=90, price_inr_qtl=4500,
                cost_inr_ha=90000, water_need_mm=900, duration_days=300,
                demand_index=0.88, volatility=0.24),
    "grapes": _p(name="grapes", category="fruit", yield_qtl_ha=200, price_inr_qtl=5000,
                 cost_inr_ha=250000, water_need_mm=800, duration_days=240,
                 demand_index=0.83, volatility=0.28),
    "watermelon": _p(name="watermelon", category="fruit", yield_qtl_ha=250, price_inr_qtl=800,
                     cost_inr_ha=90000, water_need_mm=600, duration_days=90,
                     demand_index=0.66, volatility=0.30),
    "muskmelon": _p(name="muskmelon", category="fruit", yield_qtl_ha=180, price_inr_qtl=1200,
                    cost_inr_ha=80000, water_need_mm=550, duration_days=85,
                    demand_index=0.62, volatility=0.29),
    "apple": _p(name="apple", category="fruit", yield_qtl_ha=100, price_inr_qtl=7000,
                cost_inr_ha=200000, water_need_mm=900, duration_days=240,
                demand_index=0.79, volatility=0.23),
    "orange": _p(name="orange", category="fruit", yield_qtl_ha=120, price_inr_qtl=3000,
                 cost_inr_ha=110000, water_need_mm=900, duration_days=240,
                 demand_index=0.75, volatility=0.22),
    "papaya": _p(name="papaya", category="fruit", yield_qtl_ha=400, price_inr_qtl=1200,
                 cost_inr_ha=160000, water_need_mm=1200, duration_days=270,
                 demand_index=0.77, volatility=0.27),
    "coconut": _p(name="coconut", category="plantation", yield_qtl_ha=90, price_inr_qtl=3000,
                  cost_inr_ha=80000, water_need_mm=1500, duration_days=365,
                  demand_index=0.81, volatility=0.19),
    "cotton": _p(name="cotton", category="fibre", yield_qtl_ha=15, price_inr_qtl=7000,
                 cost_inr_ha=40000, water_need_mm=700, duration_days=180,
                 demand_index=0.90, volatility=0.26),
    "jute": _p(name="jute", category="fibre", yield_qtl_ha=25, price_inr_qtl=4500,
               cost_inr_ha=30000, water_need_mm=1000, duration_days=120,
               demand_index=0.58, volatility=0.24),
    "coffee": _p(name="coffee", category="plantation", yield_qtl_ha=8, price_inr_qtl=12000,
                 cost_inr_ha=120000, water_need_mm=1500, duration_days=300,
                 demand_index=0.86, volatility=0.32),
}

CATEGORY_LABELS = {
    "cereal": "Cereal",
    "pulse": "Pulse",
    "fruit": "Fruit",
    "plantation": "Plantation",
    "fibre": "Fibre",
}


def get_profile(crop: str) -> CropProfile:
    try:
        return CROP_PROFILES[crop]
    except KeyError as exc:
        raise KeyError(f"No economics profile for crop {crop!r}") from exc


def seasonal_rainfall_mm(profile: CropProfile, rainfall_mm_per_month: float) -> float:
    """Convert mean monthly rainfall into rainfall over the crop cycle.

    The dataset records rainfall as a monthly figure (roughly 20–300 mm),
    so it must be scaled by the number of months the crop is in the ground
    before it can be compared with a seasonal water requirement.
    """
    months = max(profile.duration_days, 30) / 30.0
    return max(0.0, rainfall_mm_per_month) * months


def water_coverage(profile: CropProfile, rainfall_mm: float, irrigation_mm: float = 0.0) -> float:
    """Fraction of the crop's seasonal water requirement that is met (capped at 1.0)."""
    supply = seasonal_rainfall_mm(profile, rainfall_mm) + max(0.0, irrigation_mm)
    return min(1.0, supply / profile.water_need_mm)


def irrigation_gap_mm(profile: CropProfile, rainfall_mm: float, irrigation_mm: float = 0.0) -> float:
    supply = seasonal_rainfall_mm(profile, rainfall_mm) + max(0.0, irrigation_mm)
    return max(0.0, profile.water_need_mm - supply)


def demand_factor(profile: CropProfile, market_pressure: float = 0.0) -> float:
    """Scale revenue by market pull, modulated by a user-supplied pressure.

    ``market_pressure`` is a signed nudge in [-1, 1]: positive means the
    user expects stronger demand than the reference baseline.
    """
    base = 0.75 + 0.5 * profile.demand_index
    return base * (1.0 + 0.25 * max(-1.0, min(1.0, market_pressure)))


def risk_discount(profile: CropProfile) -> float:
    """Revenue haircut for price volatility."""
    return 1.0 - 0.20 * profile.volatility


def potential_profit(profile: CropProfile, market_pressure: float = 0.0) -> float:
    """Net profit per hectare at full water supply, after market and risk adjustment."""
    revenue = profile.gross_revenue * demand_factor(profile, market_pressure)
    revenue *= risk_discount(profile)
    return revenue - profile.cost_inr_ha


def adjusted_profit(
    profile: CropProfile,
    rainfall_mm: float,
    irrigation_mm: float = 0.0,
    market_pressure: float = 0.0,
) -> float:
    """Expected net profit per hectare after water shortfall and market risk."""
    coverage = water_coverage(profile, rainfall_mm, irrigation_mm)
    revenue = profile.gross_revenue * demand_factor(profile, market_pressure)
    revenue *= risk_discount(profile)
    # A water shortfall scales yield down proportionally (linear approximation).
    revenue *= coverage
    return revenue - profile.cost_inr_ha


def rotation_penalty(previous_crop: str | None, crop: str, category: str) -> float:
    """Return a multiplicative penalty for poor rotation practice.

    Repeating the same crop depletes the same nutrients and accumulates the
    same pests, so it is penalised. Repeating the same family is penalised
    less severely. The penalty nudges the ranking without vetoing a crop
    that is clearly the best agronomic fit.
    """
    if not previous_crop:
        return 1.0
    previous_crop = previous_crop.strip().lower()
    if previous_crop == crop:
        return 0.75
    prev_profile = CROP_PROFILES.get(previous_crop)
    if prev_profile and prev_profile.category == category:
        return 0.92
    return 1.0


def catalogue() -> list[dict]:
    return [p.as_dict() for p in CROP_PROFILES.values()]
