"""Training and chronological validation of the early rule with payment and purchase signals
(ADR 0019).

Training measures every Sunday from two months after the order coverage start through the last
Sunday before the validation month, seeing nothing from the validation month onward. Validation
measures every Sunday from the validation month onward, as the weekly production run does. The
all-variable models train on the #13 training rows.
"""

import csv
from datetime import date, timedelta
from io import StringIO

from churn_features import customer_purchases, export_dataset, shift_month
from churn_model.baselines import fit
from churn_model.evaluation import evaluate, validation_references
from churn_model.features import (
    DELAY_TITLES,
    customer_titles,
    features_from_purchases,
    paid_titles,
    risk_inputs,
    visible_titles,
)
from churn_model.model import BANDS, LOST_DAYS, RECENCY_CUTOFF_DAYS, band

DEFAULT_DELAY_CUTOFF = 2
# Chosen on the training Sundays only, stable in both training halves (ADR 0019).
OVERDUE_TITLE = True
INTERVAL_RATIO_CUTOFF = 5
# The manager asked for 2 days and for 1 day as sensitivity (2026-12-09).
DELAY_CANDIDATES = (1, 2)
WARMUP_MONTHS = 2
RULE_DAYS = 60
BASELINES = ("logistic_regression", "gradient_boosting")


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


def period(purchases, paid, titles, references, coverage_end, last_warning_day=None) -> dict:
    """The purchases seen up to `coverage_end` and the risk inputs at every reference."""
    seen = {customer: [order for order in orders if order[0] <= coverage_end]
            for customer, orders in purchases.items()}
    seen = {customer: orders for customer, orders in seen.items() if orders}
    grid = {}
    for reference in references:
        for customer, values in risk_inputs(seen, paid, reference, DELAY_TITLES, titles=titles).items():
            grid[customer, reference] = values
    return {
        "references": references, "end": coverage_end, "last_warning_day": last_warning_day,
        "purchases": seen, "days": {customer: [day for day, _ in orders] for customer, orders in seen.items()},
        "grid": grid,
    }


def flags(window: dict, test) -> set:
    """References at which a customer not yet lost meets `test`."""
    return {key for key, values in window["grid"].items()
            if values["recency_days"] < LOST_DAYS and test(values)}


def measure(window: dict, flagged: set) -> dict:
    result = evaluate(window["days"], flagged, window["references"], window["end"],
                      last_warning_day=window["last_warning_day"])
    return result["model"] | {
        "events": result["events"],
        "alerts_per_week": len(flagged) / len(window["references"]),
    }


def official_rule(window: dict) -> dict:
    """The 60-day rule as the PM decided on 2026-12-08: it fires on day 61, 29 days ahead."""
    result = evaluate(window["days"], set(), window["references"], window["end"],
                      last_warning_day=window["last_warning_day"])
    return result["rule"] | {"events": result["events"]}


def signals(delay_cutoff: float) -> dict:
    return {"recency_cutoff": RECENCY_CUTOFF_DAYS, "delay_cutoff": delay_cutoff,
            "overdue_title": OVERDUE_TITLE, "interval_ratio_cutoff": INTERVAL_RATIO_CUTOFF}


def combined(delay_cutoff: float):
    """The model: 54 days or more and any of the three signals."""
    return lambda values: band(values, **signals(delay_cutoff)) == "HIGH"


def delay_only(delay_cutoff: float):
    """The manager's proposal: 54 days or more and a recent payment delay alone."""
    return lambda values: band(values, recency_cutoff=RECENCY_CUTOFF_DAYS, delay_cutoff=delay_cutoff) == "HIGH"


def early_alert(values: dict) -> bool:
    return values["recency_days"] >= RECENCY_CUTOFF_DAYS


def rule_weekly(values: dict) -> bool:
    return values["recency_days"] > RULE_DAYS


def baseline(kind, training_rows, windows, titles, coverage) -> dict:
    """An all-variable model with its high cut-off chosen on the training Sundays against the
    rule, then measured on validation."""
    probability = fit(training_rows, kind)
    scored = {}
    for name, window in windows.items():
        keys, batch = [], []
        for reference in window["references"]:
            at_reference = features_from_purchases(
                window["purchases"], titles, reference,
                order_coverage_start=coverage["order_coverage_start"],
                order_coverage_end=window["end"],
                payment_coverage_start=coverage["payment_coverage_start"],
            )
            for customer, values in at_reference.items():
                if (customer, reference) in window["grid"] and values["recency_days"] < LOST_DAYS:
                    keys.append((customer, reference))
                    batch.append(values)
        scored[name] = dict(zip(keys, probability(batch), strict=True))

    def flagged(name, threshold):
        return {key for key, value in scored[name].items() if value >= threshold}

    training = windows["training"]
    candidates = []
    for threshold in sorted({round(value, 2) for value in scored["training"].values()} - {0.0}):
        result = measure(training, flagged("training", threshold))
        candidates.append({"threshold": threshold, "found_ahead": result["found_ahead"],
                           "precision": result["precision"]})
    high = choose_high_cutoff(candidates, official_rule(training)["precision"])
    return {"high_cutoff": high, "validation": measure(windows["validation"], flagged("validation", high))}


def train_and_validate(
    orders, receivables, *,
    order_coverage_start: date, order_coverage_end: date,
    payment_coverage_start: date, payment_coverage_end: date,
    validation_month: date, version: str, delay_cutoff: float = DEFAULT_DELAY_CUTOFF,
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
    training_rows = [row for row in csv.DictReader(StringIO(dataset.decode("utf-8")))
                     if row["split"] == "train"]
    if not training_rows:
        raise ValueError("The coverage leaves no training rows.")
    training_end = validation_month - timedelta(days=1)

    purchases = customer_purchases(orders, titles, order_coverage_start, order_coverage_end)
    paid = {customer: [(day, late) for day, late in payments
                       if payment_coverage_start <= day <= payment_coverage_end]
            for customer, payments in paid_titles(titles).items()}
    open_titles = {customer: [title for title in items
                              if payment_coverage_start <= title[0] <= payment_coverage_end]
                   for customer, items in customer_titles(titles).items()}
    validation_refs = validation_references(validation_month, order_coverage_end)
    training_refs = validation_references(shift_month(order_coverage_start, WARMUP_MONTHS), training_end)
    middle = len(validation_refs) // 2
    training_middle = len(training_refs) // 2

    def window(references, end, last_warning_day=None):
        return period(purchases, paid, open_titles, references, end, last_warning_day)

    windows = {
        "training": window(training_refs, training_end),
        "training_first_half": window(training_refs[:training_middle], training_end,
                                      training_refs[training_middle] - timedelta(days=1)),
        "training_second_half": window(training_refs[training_middle:], training_end),
        "validation": window(validation_refs, order_coverage_end),
        "first_half": window(validation_refs[:middle], order_coverage_end,
                             validation_refs[middle] - timedelta(days=1)),
        "second_half": window(validation_refs[middle:], order_coverage_end),
    }
    training, validation = windows["training"], windows["validation"]
    rule = official_rule(validation)
    if rule["events"] == 0:
        raise ValueError("The coverage leaves no validation event to evaluate.")

    probabilities = {}
    for label in BANDS:
        result = measure(training, flags(training, lambda values, label=label: band(
            values, **signals(delay_cutoff)) == label))
        if result["precision"] is None:
            raise ValueError(f"No training customer falls in the {label} band.")
        probabilities[label] = result["precision"]

    chosen = combined(delay_cutoff)
    final = measure(validation, flags(validation, chosen))
    model = {
        "version": version,
        "kind": "early-recency-signals",
        "recency_cutoff_days": RECENCY_CUTOFF_DAYS,
        "delay_cutoff_days": delay_cutoff,
        "delay_titles": DELAY_TITLES,
        "overdue_title": OVERDUE_TITLE,
        "interval_ratio_cutoff": INTERVAL_RATIO_CUTOFF,
        "probabilities": probabilities,
        "order_coverage_start": order_coverage_start.isoformat(),
        "payment_coverage_start": payment_coverage_start.isoformat(),
        "validation_month": validation_month.isoformat()[:7],
    }
    coverage = {"order_coverage_start": order_coverage_start, "payment_coverage_start": payment_coverage_start}
    report = {
        "version": version,
        "recency_cutoff_days": RECENCY_CUTOFF_DAYS,
        "delay_cutoff_days": delay_cutoff,
        "delay_titles": DELAY_TITLES,
        "overdue_title": OVERDUE_TITLE,
        "interval_ratio_cutoff": INTERVAL_RATIO_CUTOFF,
        "probabilities": probabilities,
        "events": final["events"],
        "model": final,
        "model_found_ahead_share": final["found_ahead"] / final["events"],
        "rule": rule,
        "rule_weekly": measure(validation, flags(validation, rule_weekly)),
        "early_alert": measure(validation, flags(validation, early_alert)),
        "goal_met": bool(
            final["found_ahead"] >= 0.7 * final["events"]
            and final["precision"] is not None
            and (rule["precision"] is None or final["precision"] >= rule["precision"])
        ),
        "delay_only": [
            {"delay_cutoff_days": candidate,
             "training": measure(training, flags(training, delay_only(candidate))),
             "validation": measure(validation, flags(validation, delay_only(candidate)))}
            for candidate in DELAY_CANDIDATES
        ],
        "training": {
            "model": measure(training, flags(training, chosen)),
            "rule": official_rule(training),
            "rule_weekly": measure(training, flags(training, rule_weekly)),
        },
        **{name: {"model": measure(windows[name], flags(windows[name], chosen)),
                  "rule": official_rule(windows[name])}
           for name in ("training_first_half", "training_second_half", "first_half", "second_half")},
        "baselines": {kind: baseline(kind, training_rows, {name: windows[name] for name in ("training", "validation")},
                                      titles, coverage) for kind in BASELINES},
        "training_rows": len(training_rows),
        "training_first_reference": training_refs[0].isoformat(),
        "training_last_reference": training_refs[-1].isoformat(),
        "training_coverage_end": training_end.isoformat(),
        "validation_first_reference": validation_refs[0].isoformat(),
        "validation_last_reference": validation_refs[-1].isoformat(),
        "coverage_end": order_coverage_end.isoformat(),
    }
    return model, report
