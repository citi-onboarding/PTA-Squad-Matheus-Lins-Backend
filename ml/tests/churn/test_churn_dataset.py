"""F26 / US-026 / RN-17, RN-18, RN-20 dataset acceptance tests."""

import csv
import importlib.util
import io
from datetime import date

import pytest


@pytest.fixture
def export():
    def call(*args, **kwargs):
        assert importlib.util.find_spec("churn_features") is not None, (
            "F26 has no public Python dataset exporter"
        )
        from churn_features import export_dataset

        return export_dataset(*args, **kwargs)

    return call


def order(day, number, cents=100, customer="SYN-A", product="P1", status="INVOICED"):
    return {
        "customer_code": customer,
        "date": date.fromisoformat(day),
        "order_number": number,
        "product_code": product,
        "total_cents": cents,
        "status": status,
    }


def title(number, issued, due, paid, source="SPREADSHEET", status="PAID"):
    return {
        "number": number,
        "customer_code": "SYN-A",
        "issued_at": date.fromisoformat(issued),
        "due_at": date.fromisoformat(due),
        "paid_at": date.fromisoformat(paid) if paid else None,
        "source": source,
        "status": status,
        "erp_order_number": number,
        "installment": "1/1",
        "amount_cents": 100,
    }


def erp_title(number, order_number, installment, issued, cents=100, customer="SYN-A"):
    """An unpaid ERP receivable: one installment of an ERP order."""
    return title(number, issued, "2027-01-31", None, "ERP", status="OPEN") | {
        "customer_code": customer,
        "erp_order_number": order_number,
        "installment": installment,
        "amount_cents": cents,
    }


# Synthetic continuous coverage through January 2027, so October 2026 is labelled.
ERP_COVERAGE = {
    "validation_month": date(2026, 10, 1),
    "order_coverage_end": date(2027, 1, 29),
    "payment_coverage_end": date(2026, 10, 31),
}


def generate(export, orders, titles=(), **overrides):
    options = {
        "order_coverage_start": date(2025, 1, 1),
        "order_coverage_end": date(2026, 9, 30),
        "payment_coverage_start": date(2025, 1, 1),
        "payment_coverage_end": date(2026, 9, 30),
        "validation_month": date(2026, 5, 1),
    }
    return export(orders, titles, **(options | overrides))


def parse(output):
    assert output, "F26 must emit a customer-month CSV for covered inputs"
    return list(csv.DictReader(io.StringIO(output.decode("utf-8"))))


def reference(rows, customer="SYN-A", day="2026-05-31"):
    matching = [
        row for row in rows
        if (row["customer_code"], row["reference_date"]) == (customer, day)
    ]
    assert len(matching) == 1
    return matching[0]


@pytest.fixture
def history():
    return [
        order("2025-05-31", 8, 400),
        order("2025-06-01", 1),
        order("2026-02-28", 2, 200),
        order("2026-03-01", 3, 300),
        order("2026-05-31", 4, 200),
        order("2026-05-31", 4, 300, product="P2"),
        order("2026-05-30", 5, 900, status="CANCELLED"),
    ]


@pytest.fixture
def payments():
    return [
        title(1, "2025-12-01", "2026-05-30", "2026-05-30", status="OPEN"),
        title(2, "2026-05-01", "2026-05-29", "2026-05-31"),
        title(3, "2026-05-01", "2026-05-30", None),
        title(4, "2026-05-01", "2026-05-20", "2026-06-01"),
    ]


def test_ac1_manual_dictionary_and_unique_rows(export, history, payments):
    rows = parse(generate(export, history, payments))
    assert len(rows) == len({(row["customer_code"], row["reference_date"]) for row in rows})
    expected = {
        "customer_code": "SYN-A",
        "reference_date": "2026-05-31",
        "recency_days": "0",
        "purchase_count_3m": "2",
        "purchase_count_6m": "3",
        "purchase_count_12m": "4",
        "purchase_value_cents_3m": "800",
        "purchase_value_cents_6m": "1000",
        "purchase_value_cents_12m": "1100",
        "purchase_value_change_pct_3m": "300.000000",
        "purchase_value_change_pct_6m": "900.000000",
        "purchase_value_change_pct_12m": "",
        "payment_delay_mean_days_12m": "1.000000",
        "payment_delay_max_days_12m": "2",
        "late_payment_pct_12m": "50.000000",
        "churn_target": "1",
        "baseline_over_60_days": "0",
        "split": "validation",
    }
    actual = reference(rows)
    assert actual == expected
    assert list(actual) == list(expected)


def test_ac1_incomplete_windows_empty_windows_and_zero_denominators(export):
    rows = parse(generate(export, [order("2025-07-01", 1)]))
    early = reference(rows, day="2025-07-31")
    late = reference(rows)
    assert early["purchase_count_12m"] == early["purchase_value_cents_12m"] == ""
    assert late["purchase_count_3m"] == late["purchase_value_cents_3m"] == "0"
    assert late["purchase_value_change_pct_3m"] == ""
    for column in ("payment_delay_mean_days_12m", "payment_delay_max_days_12m", "late_payment_pct_12m"):
        assert late[column] == ""


def test_ac1_history_that_covers_both_twelve_month_windows(export):
    output = generate(export, [
        order("2024-06-01", 1, 100),
        order("2025-06-01", 2, 300),
    ], order_coverage_start=date(2024, 6, 1))
    assert reference(parse(output))["purchase_value_change_pct_12m"] == "200.000000"


def test_ac1_eligibility_and_strict_baseline(export, history):
    rows = parse(generate(export, [
        *history, order("2026-04-01", 10, customer="SYN-60"),
        order("2026-03-31", 11, customer="SYN-61"),
        order("2026-06-01", 12, customer="SYN-FUTURE"),
        order("2026-05-01", 13, customer="SYN-CANCEL", status="CANCELLED"),
    ]))
    assert reference(rows, "SYN-60")["baseline_over_60_days"] == "0"
    assert reference(rows, "SYN-61")["baseline_over_60_days"] == "1"
    assert {row["customer_code"] for row in rows if row["reference_date"] == "2026-05-31"} == {
        "SYN-A", "SYN-60", "SYN-61",
    }


def test_ac1_deduplication_cannot_let_future_erp_title_hide_historical_payment(
    export, history, payments,
):
    future_duplicate = title(1, "2026-10-01", "2026-10-10", "2026-10-30", "ERP")
    wrong_source = title(20, "2026-05-01", "2026-05-02", "2026-05-31", "ERP")
    original = reference(parse(generate(export, history, payments)))
    observed = reference(parse(generate(
        export, history, [*payments, payments[1], future_duplicate, wrong_source],
    )))
    assert observed == original
    assert observed["late_payment_pct_12m"] == "50.000000"


def test_ac1_future_events_can_change_label_without_changing_features(export, history, payments):
    before = reference(parse(generate(export, history, payments[:3])))
    after = reference(parse(generate(
        export, [*history, order("2026-06-01", 10)], payments,
    )))
    assert before.pop("churn_target") == "1"
    assert after.pop("churn_target") == "0"
    assert before == after


@pytest.mark.parametrize(("purchase", "horizon", "expected"), [
    ("2026-08-28", 90, "0"),
    ("2026-08-29", 90, "0"),
    ("2026-08-30", 90, "1"),
    ("2026-08-29", 89, "1"),
    ("2026-07-10", 90, "0"),  # 101 days between purchases, but return on R+40.
])
def test_ac2_rn18_docudata_forward_window(export, history, purchase, horizon, expected):
    examples = [
        *history, order("2026-03-31", 10, customer="SYN-B"),
        order(purchase, 11, customer="SYN-A"),
        order(purchase, 12, customer="SYN-B"),
    ]
    options = {} if horizon == 90 else {"target_days": horizon}
    rows = parse(generate(export, examples, **options))
    assert reference(rows)["churn_target"] == reference(rows, "SYN-B")["churn_target"] == expected


def test_ac2_cancelled_purchase_does_not_break_inactivity(export, history):
    output = generate(export, [*history, order("2026-08-29", 11, status="CANCELLED")])
    assert reference(parse(output))["churn_target"] == "1"


@pytest.mark.parametrize("future_order", [[], [order("2026-07-01", 10)]])
def test_ac2_incomplete_horizon_excludes_june_even_with_known_purchase(export, history, future_order):
    output = generate(
        export, [*history, *future_order], order_coverage_end=date(2026, 9, 27),
    )
    rows = parse(output)
    assert reference(rows)
    assert "2026-06-30" not in {row["reference_date"] for row in rows}


def test_ac3_purge_training_horizon_at_validation_boundary(export, history):
    rows = parse(generate(export, history))
    train = {row["reference_date"] for row in rows if row["split"] == "train"}
    validation = {row["reference_date"] for row in rows if row["split"] == "validation"}
    assert max(train) == "2025-12-31"
    assert "2026-01-31" not in train  # January 31 + 90 days is May 1.
    assert validation == {"2026-05-31", "2026-06-30"}

    shorter = parse(generate(export, history, target_days=89))
    assert reference(shorter, day="2026-01-31")["split"] == "train"


def test_ac3_missing_validation_reports_insufficient_coverage(export, history):
    with pytest.raises(ValueError, match="(?i)coverage|split"):
        generate(export, history, order_coverage_end=date(2026, 8, 28))


def test_ac4_byte_reproducibility_and_order(export, history, payments):
    orders = [*history, order("2025-06-01", 10, customer="SYN-0")]
    original = generate(export, orders, payments)
    keys = [(row["reference_date"], row["customer_code"]) for row in parse(original)]
    assert keys == sorted(keys)
    assert original == generate(export, orders, payments)
    assert original == generate(export, orders[::-1], payments[::-1])
    assert original.endswith(b"\n")
    assert b"\r" not in original


def test_ac1_payment_source_cutoff_and_erp_precedence(export, history):
    payments = [
        title(1, "2026-09-30", "2026-10-02", "2026-10-02"),
        title(2, "2026-09-30", "2026-10-03", "2026-10-18"),
        title(2, "2026-09-30", "2026-10-03", "2026-10-20"),
        title(2, "2026-10-01", "2026-10-03", "2026-10-05", "ERP"),
        title(3, "2026-10-01", "2026-10-03", "2026-10-18"),
    ]
    # The pure calculation has explicitly synthetic continuous coverage.
    rows = parse(generate(
        export, history, payments,
        validation_month=date(2026, 10, 1),
        order_coverage_end=date(2027, 1, 29),
        payment_coverage_end=date(2026, 10, 31),
    ))
    october = reference(rows, day="2026-10-31")
    assert october["payment_delay_mean_days_12m"] == "1.000000"
    assert october["payment_delay_max_days_12m"] == "2"
    assert october["late_payment_pct_12m"] == "50.000000"


def test_ac1_partial_payment_window_remains_null(export, history, payments):
    rows = parse(generate(
        export, history, payments, payment_coverage_start=date(2025, 7, 1),
    ))
    may = reference(rows)
    assert may["payment_delay_mean_days_12m"] == ""
    assert may["payment_delay_max_days_12m"] == ""
    assert may["late_payment_pct_12m"] == ""


@pytest.mark.parametrize("day", ["2026-05-31", "2026-08-29"], ids=["reference", "target-day-90"])
@pytest.mark.parametrize("statuses", [("INVOICED", "CANCELLED"), ("CANCELLED", "INVOICED")])
def test_conflicting_order_item_statuses_abort_export_safely(export, history, day, statuses):
    lines = [
        order(day, 79231, product=product, status=status)
        for product, status in zip(("SYN-P-X", "SYN-P-Y"), statuses, strict=True)
    ]
    with pytest.raises(ValueError, match=r"(?i)conflict.*status") as error:
        generate(export, [*history, *lines])
    assert all(marker not in str(error.value) for marker in ("SYN-A", "79231", "SYN-P-X", "SYN-P-Y"))


@pytest.mark.parametrize(("status", "target"), [("INVOICED", "0"), ("CANCELLED", "1")])
def test_consistent_multi_item_orders_preserve_day_90_label(export, history, status, target):
    orders = [
        *history,
        order("2026-08-29", 79231, product="SYN-P-X", status=status),
        order("2026-08-29", 79231, product="SYN-P-Y", status=status),
    ]
    assert reference(parse(generate(export, orders)))["churn_target"] == target


def test_ac1_erp_order_with_installments_is_one_purchase(export, history):
    titles = [
        erp_title(101, 900, "1/3", "2026-10-05", 100),
        erp_title(102, 900, "2/3", "2026-10-05", 200),
        erp_title(103, 900, "3/3", "2026-10-05", 300),
    ]
    october = reference(parse(generate(export, history, titles, **ERP_COVERAGE)), day="2026-10-31")
    assert october["purchase_count_3m"] == "1"
    assert october["purchase_value_cents_3m"] == "600"
    assert october["recency_days"] == "26"


def test_ac1_same_erp_order_number_for_two_customers(export, history):
    titles = [
        erp_title(101, 900, "1/1", "2026-10-05", customer="SYN-A"),
        erp_title(102, 900, "1/1", "2026-10-20", customer="SYN-B"),
    ]
    rows = parse(generate(export, history, titles, **ERP_COVERAGE))
    assert reference(rows, "SYN-A", "2026-10-31")["recency_days"] == "26"
    assert reference(rows, "SYN-B", "2026-10-31")["recency_days"] == "11"
    assert reference(rows, "SYN-B", "2026-10-31")["purchase_count_3m"] == "1"


def test_ac1_erp_order_number_is_not_matched_with_a_legacy_order(export, history):
    orders = [*history, order("2026-04-10", 900, 500)]
    titles = [erp_title(101, 900, "1/1", "2026-10-05", 700)]
    october = reference(parse(generate(export, orders, titles, **ERP_COVERAGE)), day="2026-10-31")
    assert october["purchase_count_12m"] == "5"
    assert october["purchase_value_cents_12m"] == "2200"


def test_ac1_purchase_source_boundary(export, history):
    orders = [*history, order("2026-10-02", 950, 999)]
    titles = [
        erp_title(101, 901, "1/1", "2026-09-30", 999),
        title(102, "2026-10-10", "2026-11-10", None, status="OPEN"),
    ]
    october = reference(parse(generate(export, orders, titles, **ERP_COVERAGE)), day="2026-10-31")
    assert october["purchase_count_3m"] == "0"
    assert october["recency_days"] == "153"


@pytest.mark.parametrize(("issued", "expected"), [("2026-11-29", "0"), ("2026-11-30", "1")])
def test_ac2_erp_purchase_on_day_90_and_91_after_august(export, history, issued, expected):
    titles = [erp_title(101, 900, "1/1", issued)]
    rows = parse(generate(
        export, history, titles,
        order_coverage_end=date(2026, 11, 30), validation_month=date(2026, 8, 1),
    ))
    assert reference(rows, day="2026-08-31")["churn_target"] == expected


@pytest.mark.parametrize("installments", [
    [("2/2", "2026-10-05")],
    [("1/2", "2026-10-05"), ("2/2", "2026-10-06")],
    [("1/2", "2026-10-05")],
], ids=["no-first-installment", "different-issue-dates", "installment-count-open"])
def test_ac1_inconsistent_erp_order_stops_safely(export, history, installments):
    titles = [
        erp_title(101 + index, 77777, installment, issued)
        for index, (installment, issued) in enumerate(installments)
    ]
    with pytest.raises(ValueError, match="(?i)erp order") as error:
        generate(export, history, titles, **ERP_COVERAGE)
    assert all(marker not in str(error.value) for marker in ("SYN-A", "77777", "101", "102"))


@pytest.mark.parametrize(("clean_sync_started", "limit"), [
    (date(2026, 12, 1), date(2026, 11, 30)),
    (date(2026, 9, 15), date(2026, 9, 30)),
    (None, date(2026, 9, 30)),
])
def test_ac2_order_coverage_ends_before_the_last_clean_receivable_sync(clean_sync_started, limit):
    import churn_features

    assert hasattr(churn_features, "order_coverage_limit"), (
        "F26 has no coverage limit from the last clean receivable sync"
    )
    assert churn_features.order_coverage_limit(clean_sync_started) == limit

