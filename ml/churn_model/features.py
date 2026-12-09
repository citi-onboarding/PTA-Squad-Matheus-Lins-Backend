"""The #13 features of every customer at any reference day (design D2)."""

from collections.abc import Iterable
from datetime import date

from churn_features import (
    DAY,
    OrderLine,
    Receivable,
    customer_purchases,
    delays_by_customer,
    payment_variables,
    purchase_variables,
    shift_day,
)

FEATURES = (
    "recency_days",
    "purchase_count_3m", "purchase_count_6m", "purchase_count_12m",
    "purchase_value_cents_3m", "purchase_value_cents_6m", "purchase_value_cents_12m",
    "purchase_value_change_pct_3m", "purchase_value_change_pct_6m", "purchase_value_change_pct_12m",
    "payment_delay_mean_days_12m", "payment_delay_max_days_12m", "late_payment_pct_12m",
)


def visible_titles(receivables: Iterable[Receivable]) -> list[Receivable]:
    """ERP versions first, as the #13 export resolves duplicated title numbers."""
    return sorted(receivables, key=lambda title: title["source"] != "ERP")


def features_by_customer(
    orders: Iterable[OrderLine],
    receivables: Iterable[Receivable],
    reference: date,
    *,
    order_coverage_start: date,
    order_coverage_end: date,
    payment_coverage_start: date,
) -> dict[str, dict]:
    """Features at `reference` for each customer with an invoiced purchase on or before it.

    Each trailing window runs from the day after the reference shifted back n calendar months up
    to the reference, which is the #13 window at a month end. Payments are covered through the
    order coverage end.
    """
    titles = visible_titles(receivables)
    purchases = customer_purchases(orders, titles, order_coverage_start, order_coverage_end)
    return features_from_purchases(
        purchases, titles, reference,
        order_coverage_start=order_coverage_start,
        order_coverage_end=order_coverage_end,
        payment_coverage_start=payment_coverage_start,
    )


def features_from_purchases(
    purchases: dict[str, list[tuple[date, int]]],
    titles: list[Receivable],
    reference: date,
    *,
    order_coverage_start: date,
    order_coverage_end: date,
    payment_coverage_start: date,
) -> dict[str, dict]:
    after = reference + DAY
    payment_start = shift_day(after, -12)
    delays = (
        delays_by_customer(titles, payment_start, reference)
        if payment_coverage_start <= payment_start and reference <= order_coverage_end
        else {}
    )
    result = {}
    for customer, orders in purchases.items():
        past = [order for order in orders if order[0] <= reference]
        if not past:
            continue
        values = (
            (reference - past[-1][0]).days,
            *purchase_variables(past, after, order_coverage_start),
            *payment_variables(delays.get(customer, [])),
        )
        result[customer] = dict(zip(FEATURES, values, strict=True))
    return result
