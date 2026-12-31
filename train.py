"""Train, evaluate and persist the crop recommendation model.

Usage:
    python -m cropwise.train
    python -m cropwise.train --folds 5
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.inspection import permutation_importance
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
)
from sklearn.model_selection import StratifiedKFold, cross_validate, train_test_split

from .config import (
    ARTIFACT_DIR,
    CV_FOLDS,
    METRICS_PATH,
    MODEL_PATH,
    RANDOM_STATE,
    RAW_FEATURES,
)
from .data import dataset_summary, load_dataset, load_raw
from .features import FEATURE_DESCRIPTIONS
from .model import candidate_models


def top_k_accuracy(y_true: np.ndarray, proba: np.ndarray, classes: np.ndarray, k: int = 3) -> float:
    k = min(k, proba.shape[1])
    order = np.argsort(proba, axis=1)[:, ::-1][:, :k]
    hits = [yt in classes[row] for yt, row in zip(y_true, order)]
    return float(np.mean(hits))


def crop_profiles(X: pd.DataFrame, y: pd.Series) -> dict:
    """Per-crop feature distributions, used for human-readable explanations."""
    frame = X.copy()
    frame["_target"] = y.to_numpy()
    profiles: dict[str, dict] = {}
    for crop, group in frame.groupby("_target"):
        profiles[str(crop)] = {
            feature: {
                "q10": round(float(group[feature].quantile(0.10)), 4),
                "q50": round(float(group[feature].quantile(0.50)), 4),
                "q90": round(float(group[feature].quantile(0.90)), 4),
                "min": round(float(group[feature].min()), 4),
                "max": round(float(group[feature].max()), 4),
                "mean": round(float(group[feature].mean()), 4),
                "std": round(float(group[feature].std(ddof=0)), 4),
            }
            for feature in RAW_FEATURES
        }
    return profiles


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Train the CropWise model")
    parser.add_argument("--folds", type=int, default=CV_FOLDS)
    parser.add_argument("--test-size", type=float, default=0.2)
    args = parser.parse_args(argv)

    X, y = load_dataset()
    raw = load_raw()
    summary = dataset_summary(raw)
    print(f"Loaded {summary['rows']} rows, {summary['crops']} crops, {len(RAW_FEATURES)} raw features")

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=args.test_size, stratify=y, random_state=RANDOM_STATE
    )
    print(f"Split: {len(X_train)} train / {len(X_test)} holdout")

    cv = StratifiedKFold(n_splits=args.folds, shuffle=True, random_state=RANDOM_STATE)
    scoring = {
        "accuracy": "accuracy",
        "macro_f1": "f1_macro",
        "weighted_f1": "f1_weighted",
    }

    results: dict[str, dict] = {}
    print("\n5-fold cross-validation on the training split")
    print(f"{'model':<24}{'accuracy':>10}{'macro_f1':>10}{'weighted_f1':>13}")
    print("-" * 57)

    for name, pipeline in candidate_models().items():
        scores = cross_validate(
            pipeline, X_train, y_train, cv=cv, scoring=scoring, n_jobs=-1
        )
        entry = {metric: float(np.mean(vals)) for metric, vals in scores.items() if metric.startswith("test_")}
        entry = {k.replace("test_", ""): v for k, v in entry.items()}
        entry["std_macro_f1"] = float(np.std(scores["test_macro_f1"]))
        results[name] = entry
        print(f"{name:<24}{entry['accuracy']:>10.4f}{entry['macro_f1']:>10.4f}{entry['weighted_f1']:>13.4f}")

    best_name = max(results, key=lambda k: results[k]["macro_f1"])
    print(f"\nBest model by macro-F1: {best_name}")

    pipeline = candidate_models()[best_name]
    pipeline.fit(X_train, y_train)

    proba = pipeline.predict_proba(X_test)
    preds = pipeline.predict(X_test)
    classes = np.asarray(pipeline.classes_)

    holdout = {
        "accuracy": float(accuracy_score(y_test, preds)),
        "macro_f1": float(f1_score(y_test, preds, average="macro")),
        "weighted_f1": float(f1_score(y_test, preds, average="weighted")),
        "top3_accuracy": top_k_accuracy(y_test.to_numpy(), proba, classes, k=3),
    }
    print(
        f"Holdout — accuracy {holdout['accuracy']:.4f} | macro-F1 {holdout['macro_f1']:.4f} "
        f"| top-3 {holdout['top3_accuracy']:.4f}"
    )

    report = classification_report(y_test, preds, output_dict=True, zero_division=0)
    per_class = {
        k: {m: round(float(v[m]), 4) for m in ("precision", "recall", "f1-score", "support")}
        for k, v in report.items()
        if k not in ("accuracy", "macro avg", "weighted avg")
    }
    cm = confusion_matrix(y_test, preds, labels=classes).tolist()

    print("Computing permutation importance on holdout ...")
    perm = permutation_importance(
        pipeline, X_test, y_test, n_repeats=5, random_state=RANDOM_STATE, scoring="f1_macro", n_jobs=-1
    )
    importances = [
        {"feature": feature, "importance": round(float(mean), 5)}
        for feature, mean in zip(X_test.columns, perm.importances_mean)
    ]
    importances.sort(key=lambda d: d["importance"], reverse=True)

    # Refit on all available data before shipping the artifact.
    pipeline.fit(X, y)

    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    bundle = {
        "pipeline": pipeline,
        "model_name": best_name,
        "classes": [str(c) for c in pipeline.classes_],
        "profiles": crop_profiles(X, y),
        "raw_features": RAW_FEATURES,
        "feature_descriptions": FEATURE_DESCRIPTIONS,
    }
    joblib.dump(bundle, MODEL_PATH, compress=3)

    metrics = {
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset": summary,
        "best_model": best_name,
        "cv": results,
        "holdout": holdout,
        "per_class": per_class,
        "confusion_matrix": cm,
        "classes": [str(c) for c in classes],
        "feature_importance": importances,
    }
    METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    print(f"\nSaved model  -> {MODEL_PATH}")
    print(f"Saved metrics-> {METRICS_PATH}")
    print("\nTop features:")
    for row in importances[:8]:
        print(f"  {row['feature']:<20}{row['importance']:>8.4f}")


if __name__ == "__main__":
    main()
