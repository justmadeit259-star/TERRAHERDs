"""Model factory: feature pipeline plus candidate estimators."""

from __future__ import annotations

from sklearn.ensemble import (
    ExtraTreesClassifier,
    HistGradientBoostingClassifier,
    RandomForestClassifier,
)
from sklearn.linear_model import LogisticRegression
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .config import RANDOM_STATE
from .features import AgronomicFeatures


def build_pipeline(estimator, *, scale: bool = True) -> Pipeline:
    """Agronomic features, optional scaling, then the estimator."""
    steps: list[tuple[str, object]] = [("agronomy", AgronomicFeatures(include_raw=True))]
    if scale:
        steps.append(("scaler", StandardScaler()))
    steps.append(("clf", estimator))
    return Pipeline(steps)


def candidate_models() -> dict[str, Pipeline]:
    """The model shortlist compared during training."""
    return {
        "LogisticRegression": build_pipeline(
            LogisticRegression(max_iter=3000, C=1.0, random_state=RANDOM_STATE)
        ),
        "KNN": build_pipeline(
            KNeighborsClassifier(n_neighbors=7, weights="distance")
        ),
        "RandomForest": build_pipeline(
            RandomForestClassifier(
                n_estimators=500,
                max_features="sqrt",
                min_samples_leaf=1,
                random_state=RANDOM_STATE,
                n_jobs=-1,
            ),
            scale=False,
        ),
        "ExtraTrees": build_pipeline(
            ExtraTreesClassifier(
                n_estimators=500,
                max_features="sqrt",
                random_state=RANDOM_STATE,
                n_jobs=-1,
            ),
            scale=False,
        ),
        "HistGradientBoosting": build_pipeline(
            HistGradientBoostingClassifier(
                max_iter=400,
                learning_rate=0.08,
                max_leaf_nodes=31,
                random_state=RANDOM_STATE,
            ),
            scale=False,
        ),
    }
