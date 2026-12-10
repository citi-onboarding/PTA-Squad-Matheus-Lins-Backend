"""Churn events and false alarms of the model and of the 60-day rule (PM decision of 2026-12-08).

A purchase streak runs from one invoiced purchase to the next. It reaches churn at day
T = start + 90 when there is no purchase in the 90 days after its start.
"""

from collections.abc import Iterable
from datetime import date, timedelta
from statistics import median

HORIZON = timedelta(days=90)
AHEAD = timedelta(days=30)
# The rule "more than 60 days without buying" fires on day 61, 29 days before T.
RULE_DAY = timedelta(days=61)
RULE_WARNING_DAYS = (HORIZON - RULE_DAY).days


def validation_references(validation_month: date, end: date) -> list[date]:
    """Sundays from the first day of the validation month through `end`."""
    day = validation_month + timedelta(days=(6 - validation_month.weekday()) % 7)
    references = []
    while day <= end:
        references.append(day)
        day += timedelta(days=7)
    return references


def streaks(days: Iterable[date], coverage_end: date):
    """(start, next purchase, reached 90 days) for each streak whose outcome is observed."""
    ordered = sorted(set(days))
    for index, start in enumerate(ordered):
        following = ordered[index + 1] if index + 1 < len(ordered) else None
        if following is not None:
            yield start, following, following > start + HORIZON
        elif start + HORIZON <= coverage_end:
            yield start, None, True


def evaluate(
    purchases: dict[str, Iterable[date]],
    high: set[tuple[str, date]],
    references: list[date],
    coverage_end: date,
    *,
    last_warning_day: date | None = None,
) -> dict:
    """Events found by the model (HIGH at a reference) and by the rule, and their correct flags.

    `last_warning_day` limits the events to those whose T − 30 falls on or before it, to split
    the validation period without counting an event twice.
    """
    first, last = references[0], references[-1]
    events = 0
    model = {"found_ahead": 0, "flagged_before_t": 0, "flags": 0, "correct_flags": 0}
    rule = {"found_ahead": 0, "flagged_before_t": 0, "flags": 0, "correct_flags": 0}
    warnings = []
    for customer, days in purchases.items():
        for start, following, reached in streaks(days, coverage_end):
            churn_day = start + HORIZON
            # A flag counts while the customer is in this streak and not yet lost.
            until = min(following, churn_day) if following else churn_day
            flagged = [day for day in references if start <= day < until and (customer, day) in high]
            if flagged:
                model["flags"] += 1
                model["correct_flags"] += reached
            rule_day = start + RULE_DAY
            if (following is None or following > rule_day) and first <= rule_day <= last:
                rule["flags"] += 1
                rule["correct_flags"] += reached

            if not reached or not first + AHEAD <= churn_day <= coverage_end:
                continue
            if last_warning_day is not None and churn_day - AHEAD > last_warning_day:
                continue
            events += 1
            rule["flagged_before_t"] += 1
            if flagged:
                warning = (churn_day - flagged[0]).days
                warnings.append(warning)
                model["flagged_before_t"] += 1
                model["found_ahead"] += warning >= AHEAD.days

    model["median_warning_days"] = median(warnings) if warnings else None
    rule["median_warning_days"] = RULE_WARNING_DAYS if events else None
    for method in (model, rule):
        method["precision"] = method["correct_flags"] / method["flags"] if method["flags"] else None
    return {"events": events, "model": model, "rule": rule}
