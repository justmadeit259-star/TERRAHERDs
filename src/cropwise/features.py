"""Agronomic feature engineering.

Raw soil tests give four numbers (N, P, K, pH) and weather gives three
(temperature, humidity, rainfall). Those seven readings alone are a weak
signal, so this module derives the indices an agronomist actually reasons
with: nutrient balance, plant-available phosphorus, reference
evapotranspiration, water balance, aridity, growing-degree days and soil
fertility.

Every transform is stateless and uses fixed agronomic reference scales, so
there is no leakage from the training set into feature construction.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin

from .config import NUTRIENT_SCALE, RAW_FEATURES

EPS = 1e-9

FEATURE_DESCRIPTIONS: dict[str, str] = {
    "n_norm": "Nitrogen as a fraction of the reference scale",
    "p_norm": "Phosphorus as a fraction of the reference scale",
    "k_norm": "Potassium as a fraction of the reference scale",
    "npk_total": "Total NPK availability (raw units)",
    "npk_cv": "Coefficient of variation across NPK — soil imbalance index",
    "fertility": "Weighted nutrient fertility score (0–1 scale)",
    "n_p_ratio": "Nitrogen-to-phosphorus ratio",
    "n_k_ratio": "Nitrogen-to-potassium ratio",
    "p_k_ratio": "Phosphorus-to-potassium ratio",
    "reference_et": "Reference evapotranspiration, mm/day (Hargreaves-style)",
    "seasonal_et": "Reference evapotranspiration over a 30-day window, mm",
    "water_balance": "Rainfall minus seasonal ET — surplus or deficit, mm",
    "aridity": "Seasonal ET per mm of rainfall — higher means drier",
    "ph_offset": "Distance of soil pH from the neutral optimum of 6.5",
    "p_availability": "Plant-available phosphorus curve centred on pH 6.5",
    "k_availability": "Potassium availability curve (rises with pH)",
    "n_availability": "Nitrogen mineralisation curve centred on pH 6.8",
    "temp_humidity": "Temperature–humidity interaction (heat × moisture)",
    "gdd": "Growing degree days above a 10 °C base",
    "rainfall_log": "Log-transformed rainfall (compresses monsoon extremes)",
    "humidity_deficit": "Saturation deficit (100 − humidity)",
    "temp_opt_offset": "Distance of temperature from the 25 °C optimum",
    "is_tropical": "Temperature at or above 24 °C",
    "is_humid": "Relative humidity at or above 70 %",
    "is_high_rainfall": "Rainfall at or above 150 mm",
}


def _as_frame(X) -> pd.DataFrame:
    if isinstance(X, pd.DataFrame):
        return X
    arr = np.asarray(X, dtype=float)
    if arr.ndim == 1:
        arr = arr.reshape(1, -1)
    return pd.DataFrame(arr, columns=RAW_FEATURES)


class AgronomicFeatures(BaseEstimator, TransformerMixin):
    """Derive agronomic indices from raw soil and climate readings."""

    def __init__(self, include_raw: bool = True):
        self.include_raw = include_raw

    def fit(self, X, y=None):  # noqa: N803 - sklearn API
        _as_frame(X)  # validate shape early
        return self

    def transform(self, X):  # noqa: N803 - sklearn API
        df = _as_frame(X)

        n = df["N"].to_numpy(dtype=float)
        p = df["P"].to_numpy(dtype=float)
        k = df["K"].to_numpy(dtype=float)
        temp = df["temperature"].to_numpy(dtype=float)
        hum = df["humidity"].to_numpy(dtype=float)
        ph = df["ph"].to_numpy(dtype=float)
        rain = df["rainfall"].to_numpy(dtype=float)

        n_norm = n / NUTRIENT_SCALE["N"]
        p_norm = p / NUTRIENT_SCALE["P"]
        k_norm = k / NUTRIENT_SCALE["K"]
        npk = np.vstack([n_norm, p_norm, k_norm])
        npk_mean = npk.mean(axis=0)

        reference_et = 0.1195 * (temp + 17.8)  # mm/day
        seasonal_et = reference_et * 30.0

        out = {
            "n_norm": n_norm,
            "p_norm": p_norm,
            "k_norm": k_norm,
            "npk_total": n + p + k,
            "npk_cv": npk.std(axis=0) / (npk_mean + EPS),
            "fertility": 0.4 * n_norm + 0.3 * p_norm + 0.3 * k_norm,
            "n_p_ratio": n / (p + 1.0),
            "n_k_ratio": n / (k + 1.0),
            "p_k_ratio": p / (k + 1.0),
            "reference_et": reference_et,
            "seasonal_et": seasonal_et,
            "water_balance": rain - seasonal_et,
            "aridity": seasonal_et / (rain + 1.0),
            "ph_offset": np.abs(ph - 6.5),
            "p_availability": np.exp(-((ph - 6.5) ** 2) / 1.2),
            "k_availability": 1.0 / (1.0 + np.exp(-(ph - 6.0))),
            "n_availability": np.exp(-((ph - 6.8) ** 2) / 2.0),
            "temp_humidity": temp * hum / 100.0,
            "gdd": np.maximum(0.0, temp - 10.0) * 120.0,
            "rainfall_log": np.log1p(rain),
            "humidity_deficit": 100.0 - hum,
            "temp_opt_offset": np.abs(temp - 25.0),
            "is_tropical": (temp >= 24.0).astype(float),
            "is_humid": (hum >= 70.0).astype(float),
            "is_high_rainfall": (rain >= 150.0).astype(float),
        }

        result = pd.DataFrame(out, index=df.index)
        if self.include_raw:
            for col in RAW_FEATURES:
                result[col] = df[col].to_numpy(dtype=float)
        return result

    def get_feature_names_out(self, input_features=None):  # noqa: N803
        names = list(FEATURE_DESCRIPTIONS)
        if self.include_raw:
            names = names + RAW_FEATURES
        return np.asarray(names, dtype=object)
