"""F26 customer-month dataset calculation from a cleaned snapshot."""

import calendar
import csv
from collections import defaultdict
from collections.abc import Iterable
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal, localcontext
from io import StringIO
from typing import TypedDict

WINDOWS = (3, 6, 12)
ERP_CUTOFF = date(2026, 10, 1)
DAY = timedelta(days=1)
COLUMNS = (
    "customer_code", "reference_date", "recency_days",
    *(f"purchase_count_{n}m" for n in WINDOWS),
    *(f"purchase_value_cents_{n}m" for n in WINDOWS),
    *(f"purchase_value_change_pct_{n}m" for n in WINDOWS),
    "payment_delay_mean_days_12m", "payment_delay_max_days_12m", "late_payment_pct_12m",
    "churn_target", "baseline_over_60_days", "split",
)


class OrderLine(TypedDict):
    customer_code: str
    date: date
    order_number: int
    total_cents: int
    status: str


class Receivable(TypedDict):
    number: int
    customer_code: str
    issued_at: date
    due_at: date
    paid_at: date | None
    source: str
    erp_order_number: int | None
    installment: str
    amount_cents: int


def shift_month(month: date, offset: int) -> date:
    year, index = divmod(month.year * 12 + month.month - 1 + offset, 12)
    return date(year, index + 1, 1)


def shift_day(day: date, offset: int) -> date:
    """The same day `offset` calendar months away, clamped to the end of a shorter month."""
    year, index = divmod(day.year * 12 + day.month - 1 + offset, 12)
    return date(year, index + 1, min(day.day, calendar.monthrange(year, index + 1)[1]))


def covered_references(start: date, end: date, horizon: timedelta, validation: date):
    next_month = shift_month(start, 1)
    while (reference := next_month - DAY) + horizon <= end:
        if reference >= validation:
            yield next_month, "validation"
        elif reference + horizon < validation:
            yield next_month, "train"
        next_month = shift_month(next_month, 1)


def purchases_by_customer(lines: Iterable[OrderLine], start: date, end: date):
    rows = list(lines)
    covered_orders = {line["order_number"] for line in rows if start <= line["date"] <= end}
    statuses: dict[int, str] = {}
    for line in rows:
        number = line["order_number"]
        if number in covered_orders and statuses.setdefault(number, line["status"]) != line["status"]:
            raise ValueError("Conflicting statuses across items of a legacy order.")

    grouped: dict[tuple[str, int], tuple[date, int]] = {}
    for line in rows:
        day = line["date"]
        if line["status"] != "INVOICED" or not start <= day <= end:
            continue
        key = (line["customer_code"], line["order_number"])
        order_day, cents = grouped.get(key, (day, 0))
        if order_day != day:
            raise ValueError("Inconsistent dates on lines of an invoiced order.")
        grouped[key] = day, cents + line["total_cents"]

    customers: dict[str, list[tuple[date, int]]] = defaultdict(list)
    for (customer, _), order in grouped.items():
        customers[customer].append(order)
    for orders in customers.values():
        orders.sort()
    return sorted(customers.items())


def erp_purchases_by_customer(titles: list[Receivable], start: date, end: date):
    """One purchase per customer and ERP order, issued from the ERP cutoff (RN-17, RN-18)."""
    unique: dict[int, Receivable] = {}
    for title in titles:
        if title["source"] == "ERP" and title["issued_at"] >= ERP_CUTOFF:
            unique.setdefault(title["number"], title)

    # ERP order numbers repeat across customers, and never match legacy order numbers.
    groups: dict[tuple[str, int | None], list[Receivable]] = defaultdict(list)
    for title in unique.values():
        groups[(title["customer_code"], title["erp_order_number"])].append(title)

    customers: dict[str, list[tuple[date, int]]] = defaultdict(list)
    for (customer, _), installments in groups.items():
        parts = [title["installment"].split("/") for title in installments]
        totals = {part[1] for part in parts if len(part) == 2}
        consistent = (
            all(len(part) == 2 for part in parts)
            and ["1"] == [part[0] for part in parts if part[0] == "1"]
            and len({title["issued_at"] for title in installments}) == 1
            and totals == {str(len(installments))}
        )
        if not consistent:
            raise ValueError("Inconsistent installments in an ERP order.")
        day = installments[0]["issued_at"]
        if start <= day <= end:
            customers[customer].append((day, sum(title["amount_cents"] for title in installments)))
    return customers


def order_coverage_limit(clean_receivable_sync_started: date | None) -> date:
    """Last day with complete invoiced purchases: the legacy orders end on September 30, 2026,
    and ERP receivables are complete up to the day before the last clean receivable sync started."""
    legacy_end = ERP_CUTOFF - DAY
    if clean_receivable_sync_started is None:
        return legacy_end
    return max(legacy_end, clean_receivable_sync_started - DAY)


def ensure_order_coverage(order_coverage_end: date, clean_receivable_sync_started: date | None) -> None:
    """Refuse an order coverage end after the last day with complete invoiced purchases."""
    limit = order_coverage_limit(clean_receivable_sync_started)
    if order_coverage_end > limit:
        raise ValueError(
            f"Order coverage cannot extend beyond {limit.isoformat()}: legacy orders end on "
            "2026-09-30 and ERP receivables are complete only up to the day before the last "
            "clean receivable sync.",
        )


def divide(numerator: int, denominator: int) -> str:
    with localcontext(prec=40, rounding=ROUND_HALF_EVEN):
        return format(Decimal(numerator) / Decimal(denominator), ".6f")


def purchase_variables(orders: list[tuple[date, int]], next_month: date, coverage_start: date):
    counts: list[int | None] = []
    values: list[int | None] = []
    changes: list[str | None] = []
    for months in WINDOWS:
        start = shift_day(next_month, -months)
        prior_start = shift_day(start, -months)
        if start < coverage_start:
            counts.append(None)
            values.append(None)
            changes.append(None)
            continue
        current = [cents for day, cents in orders if start <= day < next_month]
        value = sum(current)
        counts.append(len(current))
        values.append(value)
        prior = sum(cents for day, cents in orders if prior_start <= day < start)
        changes.append(divide(100 * (value - prior), prior) if prior_start >= coverage_start and prior else None)
    return (*counts, *values, *changes)


def delays_by_customer(titles: list[Receivable], start: date, reference: date):
    # Select a title's visible version before filtering on its payment date.
    visible: dict[int, Receivable] = {}
    for title in titles:
        issued = title["issued_at"]
        expected_source = "SPREADSHEET" if issued < ERP_CUTOFF else "ERP"
        if issued > reference or title["source"] != expected_source:
            continue
        previous = visible.get(title["number"])
        if previous is not None:
            if previous["source"] == title["source"]:
                fields = ("customer_code", "issued_at", "due_at", "paid_at")
                if any(previous[field] != title[field] for field in fields):
                    raise ValueError("Conflicting versions of a receivable in the same source.")
                continue
            continue
        visible[title["number"]] = title

    delays: dict[str, list[int]] = defaultdict(list)
    for title in visible.values():
        paid = title["paid_at"]
        if paid is None or not start <= paid <= reference:
            continue
        due = title["due_at"]
        if due is None or paid < title["issued_at"] or due < title["issued_at"]:
            raise ValueError("Missing or inconsistent dates on a paid receivable.")
        delays[title["customer_code"]].append(max(0, (paid - due).days))
    return delays


def payment_variables(delays: list[int]):
    if not delays:
        return None, None, None
    return divide(sum(delays), len(delays)), max(delays), divide(
        100 * sum(delay > 0 for delay in delays), len(delays),
    )


def customer_purchases(orders: Iterable[OrderLine], titles: list[Receivable], start: date, end: date):
    """Invoiced purchases per customer, sorted: legacy orders up to September 30, 2026 and ERP
    receivables from October 1, so October counts once. `titles` must list ERP versions first."""
    purchases = dict(purchases_by_customer(orders, start, min(end, ERP_CUTOFF - DAY)))
    for customer, erp_orders in erp_purchases_by_customer(titles, max(start, ERP_CUTOFF), end).items():
        purchases[customer] = sorted([*purchases.get(customer, []), *erp_orders])
    return purchases


def export_dataset(
    orders: Iterable[OrderLine],
    receivables: Iterable[Receivable],
    *,
    order_coverage_start: date,
    order_coverage_end: date,
    payment_coverage_start: date,
    payment_coverage_end: date,
    validation_month: date,
    target_days: int = 90,
) -> bytes:
    """Generate a deterministic CSV from explicitly covered Recife dates."""
    if target_days <= 0 or validation_month.day != 1:
        raise ValueError("Use positive target days and the first day of a validation month.")
    if order_coverage_start > order_coverage_end or payment_coverage_start > payment_coverage_end:
        raise ValueError("Coverage dates must be in ascending order.")

    horizon = timedelta(days=target_days)
    # Process ERP versions first so discarded versions cannot affect the result.
    titles = sorted(receivables, key=lambda title: title["source"] != "ERP")
    customers = sorted(customer_purchases(orders, titles, order_coverage_start, order_coverage_end).items())
    buffer = StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(COLUMNS)
    splits = set()

    for next_month, split in covered_references(
        order_coverage_start, order_coverage_end, horizon, validation_month,
    ):
        reference = next_month - DAY
        payment_start = shift_month(next_month, -12)
        delays = (
            delays_by_customer(titles, payment_start, reference)
            if payment_coverage_start <= payment_start and reference <= payment_coverage_end
            else {}
        )
        for customer, purchases in customers:
            past = [purchase for purchase in purchases if purchase[0] <= reference]
            if not past:
                continue
            recency = (reference - past[-1][0]).days
            horizon_end = reference + horizon
            target = not any(reference < day <= horizon_end for day, _ in purchases)
            writer.writerow((
                customer, reference.isoformat(), recency,
                *purchase_variables(past, next_month, order_coverage_start),
                *payment_variables(delays.get(customer, [])),
                int(target), int(recency > 60), split,
            ))
            splits.add(split)

    if splits != {"train", "validation"}:
        raise ValueError("Insufficient order coverage or eligible purchases for both splits.")
    return buffer.getvalue().encode("utf-8")
