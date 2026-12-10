"""The #13 features of every customer at any reference day (design D2)."""

from collections.abc import Iterable
from datetime import date
from statistics import median

from churn_features import (
    DAY,
    ERP_CUTOFF,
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


# --- Inputs of the early rule with payment delay (ADR 0019) -------------------------------

DELAY_TITLES = 10


def owned_titles(receivables: Iterable[Receivable]) -> list[Receivable]:
    """Each title once, in the source that owns its issue date (spreadsheet before October 2026,
    ERP from then on), as in the #13 export."""
    visible: dict[int, Receivable] = {}
    for title in receivables:
        owner = "SPREADSHEET" if title["issued_at"] < ERP_CUTOFF else "ERP"
        if title["source"] == owner and title["number"] not in visible:
            visible[title["number"]] = title
    return list(visible.values())


def paid_titles(receivables: Iterable[Receivable]) -> dict[str, list[tuple[date, int]]]:
    """Each customer's paid titles as (payment day, days late), sorted by payment day.

    A title counts once, in its owning source. An early payment counts as 0 days late.
    """
    paid: dict[str, list[tuple[date, int]]] = {}
    for title in owned_titles(receivables):
        if title["paid_at"] is None or title["due_at"] is None:
            continue
        late = max(0, (title["paid_at"] - title["due_at"]).days)
        paid.setdefault(title["customer_code"], []).append((title["paid_at"], late))
    for payments in paid.values():
        payments.sort()
    return paid


def recent_payment_delay(
    payments: list[tuple[date, int]], reference: date, count: int = DELAY_TITLES,
) -> float | None:
    """Mean days late of the last `count` titles paid on or before the reference."""
    seen = [late for day, late in payments if day <= reference][-count:]
    return sum(seen) / len(seen) if seen else None


Title = tuple[date, date, date | None]


def customer_titles(receivables: Iterable[Receivable]) -> dict[str, list[Title]]:
    """Each customer's titles with a due date as (issue day, due day, payment day or None),
    counted once in their owning source."""
    titles: dict[str, list[Title]] = {}
    for title in owned_titles(receivables):
        if title["due_at"] is not None:
            titles.setdefault(title["customer_code"], []).append(
                (title["issued_at"], title["due_at"], title["paid_at"]))
    return titles


def overdue_title(titles: list[Title], reference: date) -> bool:
    """Whether a title issued by the reference was due before it and not paid by it."""
    return any(issued <= reference and due < reference and (paid is None or paid > reference)
               for issued, due, paid in titles)


def usual_interval(days: list[date]) -> float | None:
    """Median gap in days between consecutive purchase days; None with fewer than two."""
    ordered = sorted(set(days))
    gaps = [(later - earlier).days for earlier, later in zip(ordered, ordered[1:])]
    return float(median(gaps)) if gaps else None


def risk_inputs(
    purchases: dict[str, list[tuple[date, int]]],
    paid: dict[str, list[tuple[date, int]]],
    reference: date,
    count: int = DELAY_TITLES,
    *,
    titles: dict[str, list[Title]] | None = None,
) -> dict[str, dict]:
    """Days without buying, recent payment delay, usual purchase interval and overdue open title
    at the reference, for each customer with a purchase on or before it. Nothing after the
    reference is seen."""
    titles = titles or {}
    result = {}
    for customer, orders in purchases.items():
        days = [day for day, _ in orders if day <= reference]
        if not days:
            continue
        result[customer] = {
            "recency_days": (reference - max(days)).days,
            "recent_delay_days": recent_payment_delay(paid.get(customer, []), reference, count),
            "usual_interval_days": usual_interval(days),
            "overdue_title": overdue_title(titles.get(customer, []), reference),
        }
    return result
