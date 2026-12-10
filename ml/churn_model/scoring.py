"""Weekly scoring of the active customers (design D6)."""

from datetime import date, datetime, time, timedelta, timezone

from churn_features import customer_purchases, order_coverage_limit
from churn_model.features import customer_titles, paid_titles, risk_inputs, visible_titles
from churn_model.model import ChurnModel

# Recife observes no daylight saving time: always UTC−3.
RECIFE = timezone(timedelta(hours=-3))
MINIMUM_HISTORY = timedelta(days=90)


def week_of(reference: date) -> datetime:
    """`calculatedAt` of a scoring reference: the following Monday at 00:00 in Recife, in UTC."""
    if reference.weekday() != 6:
        raise ValueError("The reference date must be a Sunday.")
    monday = reference + timedelta(days=1)
    return datetime.combine(monday, time(), RECIFE).astimezone(timezone.utc)


def scoring_week(now: datetime) -> tuple[date, datetime]:
    """The Sunday before the current Recife week, and the Monday that starts that week."""
    today = now.astimezone(RECIFE).date()
    reference = today - timedelta(days=today.weekday() + 1)
    return reference, week_of(reference)


def ensure_complete(clean_receivable_sync_started: date | None, reference: date) -> None:
    """Refuse a reference after the last day with complete invoiced purchases."""
    limit = order_coverage_limit(clean_receivable_sync_started)
    if limit < reference:
        raise ValueError(
            f"Order coverage ends on {limit.isoformat()}, before the reference "
            f"{reference.isoformat()}: wait for a clean receivable sync after the reference.",
        )


def score_customers(model: ChurnModel, customers, orders, receivables, reference: date):
    """Rows for ACTIVE customers whose first purchase is at least 90 days before the reference,
    and the sorted codes of the ACTIVE customers skipped for insufficient history."""
    titles = visible_titles(receivables)
    purchases = customer_purchases(orders, titles, model.order_coverage_start, reference)
    paid = {customer: [payment for payment in payments if payment[0] >= model.payment_coverage_start]
            for customer, payments in paid_titles(titles).items()}
    open_titles = {customer: [title for title in items if title[0] >= model.payment_coverage_start]
                   for customer, items in customer_titles(titles).items()}
    inputs = risk_inputs(purchases, paid, reference, model.delay_titles, titles=open_titles)
    rows, skipped = [], []
    for code in sorted(customer["code"] for customer in customers if customer["status"] == "ACTIVE"):
        history = purchases.get(code)
        if not history or history[0][0] > reference - MINIMUM_HISTORY:
            skipped.append(code)
            continue
        prediction = model.predict(inputs[code])
        rows.append({
            "customer_code": code,
            "probability": prediction.probability,
            "band": prediction.band,
            "main_reason": prediction.reason,
        })
    return rows, skipped
