"""Training on the #13 rows before validation, and validation on the weekly grid (design D1, D3, D4)."""

import csv
from datetime import date, timedelta
from io import StringIO
from statistics import median

from churn_features import customer_purchases, export_dataset
from churn_model.evaluation import evaluate, validation_references
from churn_model.features import FEATURES, features_from_purchases, visible_titles
from churn_model.model import ChurnModel, transform

TRANSFORMS = {
    name: "identity" if name == "recency_days" or name.startswith(("payment_", "late_"))
    else "clip_pct" if "_change_pct_" in name
    else "log1p"
    for name in FEATURES
}


def choose_high_cutoff(candidates: list[dict], rule_precision: float | None) -> float:
    """Most events found 30 days ahead with a precision at least the rule's; ties go to the
    highest threshold. Without such a threshold, the highest precision."""
    measured = [candidate for candidate in candidates if candidate["precision"] is not None]
    matching = [
        candidate for candidate in measured
        if rule_precision is None or candidate["precision"] >= rule_precision
    ]
    if matching:
        best = max(matching, key=lambda candidate: (candidate["found_ahead"], candidate["threshold"]))
    else:
        best = max(measured, key=lambda candidate: (candidate["precision"], candidate["threshold"]))
    return best["threshold"]


def medium_cutoff(base_rate: float, high: float) -> float:
    return min(base_rate, high)


def fit(rows: list[dict]) -> tuple[float, list[dict]]:
    """L2 logistic regression on standardised, transformed features with median imputation.
    A feature without values or variance in training is left out."""
    from sklearn.linear_model import LogisticRegression

    columns = []
    for name in FEATURES:
        known = [transform(TRANSFORMS[name], float(row[name])) for row in rows if row[name] != ""]
        if not known:
            continue
        middle = median(known)
        values = [
            middle if row[name] == "" else transform(TRANSFORMS[name], float(row[name]))
            for row in rows
        ]
        mean = sum(values) / len(values)
        scale = (sum((value - mean) ** 2 for value in values) / len(values)) ** 0.5
        if scale == 0:
            continue
        columns.append(({"name": name, "transform": TRANSFORMS[name], "median": middle,
                         "mean": mean, "scale": scale}, values))

    matrix = [[(values[index] - spec["mean"]) / spec["scale"] for spec, values in columns]
              for index in range(len(rows))]
    labels = [int(row["churn_target"]) for row in rows]
    estimator = LogisticRegression(C=1.0, max_iter=1000).fit(matrix, labels)
    features = [spec | {"coefficient": float(coefficient)}
                for (spec, _), coefficient in zip(columns, estimator.coef_[0], strict=True)]
    return float(estimator.intercept_[0]), features


def with_found_ahead_share(result: dict) -> dict:
    events = result["events"]
    return result | {
        "model_found_ahead_share": result["model"]["found_ahead"] / events if events else None,
    }


def train_and_validate(
    orders, receivables, *,
    order_coverage_start: date, order_coverage_end: date,
    payment_coverage_start: date, payment_coverage_end: date,
    validation_month: date, version: str,
) -> tuple[dict, dict]:
    """The model artifact and an aggregate report. Never returns customer rows."""
    orders = list(orders)
    titles = visible_titles(receivables)
    dataset = export_dataset(
        orders, titles,
        order_coverage_start=order_coverage_start, order_coverage_end=order_coverage_end,
        payment_coverage_start=payment_coverage_start, payment_coverage_end=payment_coverage_end,
        validation_month=validation_month,
    )
    training = [row for row in csv.DictReader(StringIO(dataset.decode("utf-8")))
                if row["split"] == "train"]
    intercept, features = fit(training)
    base_rate = sum(int(row["churn_target"]) for row in training) / len(training)

    purchases = customer_purchases(orders, titles, order_coverage_start, order_coverage_end)
    references = validation_references(validation_month, order_coverage_end)
    draft = ChurnModel.from_dict({
        "version": version, "intercept": intercept, "features": features,
        "cutoffs": {"high": 1.0, "medium": 1.0},
        "order_coverage_start": order_coverage_start.isoformat(),
        "payment_coverage_start": payment_coverage_start.isoformat(),
    })
    probabilities = {}
    for reference in references:
        at_reference = features_from_purchases(
            purchases, titles, reference,
            order_coverage_start=order_coverage_start, order_coverage_end=order_coverage_end,
            payment_coverage_start=payment_coverage_start,
        )
        for customer, values in at_reference.items():
            probabilities[customer, reference] = draft.probability(values)

    days = {customer: [day for day, _ in history] for customer, history in purchases.items()}

    def flagged(threshold: float) -> set:
        return {key for key, probability in probabilities.items() if probability >= threshold}

    rule_only = evaluate(days, set(), references, order_coverage_end)
    if rule_only["events"] == 0:
        raise ValueError("The coverage leaves no validation event to evaluate.")
    candidates = []
    for threshold in sorted({round(probability, 2) for probability in probabilities.values()} - {0.0}):
        result = evaluate(days, flagged(threshold), references, order_coverage_end)
        candidates.append({"threshold": threshold, "found_ahead": result["model"]["found_ahead"],
                           "precision": result["model"]["precision"]})
    high = choose_high_cutoff(candidates, rule_only["rule"]["precision"])
    cutoffs = {"high": high, "medium": medium_cutoff(base_rate, high)}

    middle = len(references) // 2
    first_half, second_half = references[:middle], references[middle:]
    final = evaluate(days, flagged(high), references, order_coverage_end)
    precision, rule_precision = final["model"]["precision"], final["rule"]["precision"]
    model = {
        "version": version,
        "intercept": intercept,
        "features": features,
        "cutoffs": cutoffs,
        "order_coverage_start": order_coverage_start.isoformat(),
        "payment_coverage_start": payment_coverage_start.isoformat(),
        "validation_month": validation_month.isoformat()[:7],
    }
    report = with_found_ahead_share(final) | {
        "version": version,
        "cutoffs": cutoffs,
        "goal_met": bool(
            final["model"]["found_ahead"] >= 0.7 * final["events"]
            and precision is not None
            and (rule_precision is None or precision >= rule_precision)
        ),
        "thresholds": candidates,
        "training_rows": len(training),
        "training_churn_rate": base_rate,
        "training_last_reference": max(row["reference_date"] for row in training),
        "validation_first_reference": references[0].isoformat(),
        "validation_last_reference": references[-1].isoformat(),
        "coverage_end": order_coverage_end.isoformat(),
        "first_half": with_found_ahead_share(evaluate(days, flagged(high), first_half, order_coverage_end,
                                       last_warning_day=second_half[0] - timedelta(days=1))),
        "second_half": with_found_ahead_share(evaluate(days, flagged(high), second_half, order_coverage_end)),
    }
    return model, report
