"""All-variable models trained only for comparison in the validation report (ADR 0019).

They use the #13 features with the preprocessing of the first #25 model: a missing value takes the
training median, counts and amounts become log1p, variations are clipped to −100%…300%, and every
input is standardised. They are never written to `model.json`.
"""

import math
from collections.abc import Callable
from statistics import median

from churn_model.features import FEATURES

PERCENT_RANGE = (-100.0, 300.0)
TRANSFORMS = {
    name: "identity" if name == "recency_days" or name.startswith(("payment_", "late_"))
    else "clip_pct" if "_change_pct_" in name
    else "log1p"
    for name in FEATURES
}


def transform(kind: str, value: float) -> float:
    if kind == "identity":
        return value
    if kind == "log1p":
        return math.log1p(max(value, 0.0))
    if kind == "clip_pct":
        return min(max(value, PERCENT_RANGE[0]), PERCENT_RANGE[1])
    raise ValueError(f"Unknown transform {kind}.")


def preprocessing(rows: list[dict]) -> list[dict]:
    """Median, mean and scale of each feature with values and variance in training."""
    specs = []
    for name in FEATURES:
        known = [transform(TRANSFORMS[name], float(row[name])) for row in rows if row[name] not in ("", None)]
        if not known:
            continue
        middle = median(known)
        values = [middle if row[name] in ("", None) else transform(TRANSFORMS[name], float(row[name]))
                  for row in rows]
        mean = sum(values) / len(values)
        scale = (sum((value - mean) ** 2 for value in values) / len(values)) ** 0.5
        if scale:
            specs.append({"name": name, "median": middle, "mean": mean, "scale": scale})
    return specs


def vector(specs: list[dict], features: dict) -> list[float]:
    result = []
    for spec in specs:
        raw = features.get(spec["name"])
        value = spec["median"] if raw in ("", None) else transform(TRANSFORMS[spec["name"]], float(raw))
        result.append((value - spec["mean"]) / spec["scale"])
    return result


def fit(rows: list[dict], kind: str) -> Callable[[list[dict]], list[float]]:
    """A probability function trained on the #13 training rows: `logistic_regression` (L2, C = 1,
    the first #25 model) or `gradient_boosting` (scikit-learn defaults, fixed seed)."""
    from sklearn.ensemble import GradientBoostingClassifier
    from sklearn.linear_model import LogisticRegression

    specs = preprocessing(rows)
    matrix = [vector(specs, row) for row in rows]
    labels = [int(row["churn_target"]) for row in rows]
    if kind == "logistic_regression":
        estimator = LogisticRegression(C=1.0, max_iter=1000)
    elif kind == "gradient_boosting":
        estimator = GradientBoostingClassifier(random_state=0)
    else:
        raise ValueError(f"Unknown baseline {kind}.")
    estimator.fit(matrix, labels)

    def probabilities(batch: list[dict]) -> list[float]:
        if not batch:
            return []
        return [float(row[1]) for row in estimator.predict_proba([vector(specs, item) for item in batch])]

    return probabilities
