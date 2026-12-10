"""F26 / US-026 (#25): churn model training, validation against the 60-day rule, and scoring.

Synthetic data only. Dates are Recife calendar days.
"""

import csv
import importlib
import json
from datetime import date, datetime, timedelta, timezone
from io import StringIO

import pytest

from churn_features import export_dataset

DAY = timedelta(days=1)
COVERAGE = {
    "order_coverage_start": date(2025, 1, 1),
    "payment_coverage_start": date(2025, 1, 1),
}


def module(name):
    try:
        return importlib.import_module(f"churn_model.{name}")
    except ModuleNotFoundError as error:
        pytest.fail(f"#25 has no churn_model.{name} module ({error.name})")


def line(customer, day, number, cents=100, status="INVOICED"):
    return {"customer_code": customer, "date": day, "order_number": number,
            "total_cents": cents, "status": status}


def erp_title(number, customer, issued, cents=100, order=None, paid=None, due=None):
    return {"number": number, "customer_code": customer, "issued_at": issued,
            "due_at": due or issued, "paid_at": paid, "source": "ERP",
            "erp_order_number": order or number, "installment": "1/1", "amount_cents": cents}


def sheet_title(number, customer, issued, due, paid):
    return {"number": number, "customer_code": customer, "issued_at": issued, "due_at": due,
            "paid_at": paid, "source": "SPREADSHEET", "erp_order_number": None,
            "installment": "1", "amount_cents": 100}


def sundays(start, end):
    day = start + timedelta(days=(6 - start.weekday()) % 7)
    while day <= end:
        yield day
        day += 7 * DAY


# --- Features at any reference reuse the #13 definitions (design D2) ---------------------


def history():
    orders = [
        line("A", date(2025, 6, 1), 1, 100),
        line("A", date(2026, 2, 20), 2, 150),
        line("A", date(2026, 2, 21), 3, 200),
        line("A", date(2026, 3, 1), 4, 300),
        line("A", date(2026, 5, 20), 5, 500),
        line("A", date(2026, 5, 30), 6, 900, "CANCELLED"),
        line("B", date(2025, 3, 10), 7, 400),
        line("B", date(2025, 11, 5), 8, 250),
        line("B", date(2026, 7, 1), 9, 250),
    ]
    titles = [
        sheet_title(1, "A", date(2026, 4, 1), date(2026, 4, 30), date(2026, 4, 30)),
        sheet_title(2, "A", date(2026, 4, 1), date(2026, 4, 30), date(2026, 5, 2)),
        sheet_title(3, "B", date(2025, 11, 5), date(2025, 12, 5), date(2025, 12, 15)),
    ]
    return orders, titles


def test_features_at_a_month_end_equal_the_13_dataset():
    features_by_customer = module("features").features_by_customer
    orders, titles = history()
    exported = export_dataset(
        orders, titles, order_coverage_start=date(2025, 1, 1), order_coverage_end=date(2026, 9, 30),
        payment_coverage_start=date(2025, 1, 1), payment_coverage_end=date(2026, 9, 30),
        validation_month=date(2026, 5, 1),
    )
    rows = [row for row in csv.DictReader(StringIO(exported.decode()))
            if row["reference_date"] == "2026-05-31"]
    assert {row["customer_code"] for row in rows} == {"A", "B"}

    features = features_by_customer(
        orders, titles, date(2026, 5, 31), order_coverage_end=date(2026, 5, 31), **COVERAGE,
    )
    names = [name for name in rows[0] if name not in {
        "customer_code", "reference_date", "churn_target", "baseline_over_60_days", "split"}]
    for row in rows:
        computed = features[row["customer_code"]]
        assert {name: "" if computed[name] is None else str(computed[name]) for name in names} == {
            name: row[name] for name in names}


def test_features_at_a_mid_month_reference_use_trailing_calendar_months():
    features_by_customer = module("features").features_by_customer
    orders, titles = history()
    features = features_by_customer(
        orders, titles, date(2026, 5, 20), order_coverage_end=date(2026, 5, 20), **COVERAGE,
    )["A"]
    # The 3-month window is 2026-02-21..2026-05-20: orders 3, 4 and 5, not order 2.
    assert features["purchase_count_3m"] == 3
    assert features["purchase_value_cents_3m"] == 1000
    assert features["recency_days"] == 0
    # Titles paid on 2026-04-30 (on time) and 2026-05-02 (2 days late).
    assert features["payment_delay_max_days_12m"] == 2


def test_features_ignore_purchases_after_the_reference():
    features_by_customer = module("features").features_by_customer
    orders, titles = history()
    features = features_by_customer(
        orders, titles, date(2026, 6, 14), order_coverage_end=date(2026, 9, 30), **COVERAGE,
    )
    assert features["B"]["recency_days"] == (date(2026, 6, 14) - date(2025, 11, 5)).days


# --- Churn events and warning against the 60-day rule (spec: churn events) ---------------

VALIDATION = date(2026, 5, 1)


def evaluate(purchases, high, coverage_end=date(2026, 11, 30)):
    evaluation = module("evaluation")
    references = list(sundays(VALIDATION, coverage_end))
    return evaluation.evaluate(purchases, set(high), references, coverage_end)


def test_validation_references_are_the_sundays_from_the_validation_month():
    references = module("evaluation").validation_references(VALIDATION, date(2026, 5, 31))
    assert references == [date(2026, 5, 3), date(2026, 5, 10), date(2026, 5, 17),
                          date(2026, 5, 24), date(2026, 5, 31)]


def test_model_flag_35_days_before_t_finds_the_event():
    result = evaluate({"X": [date(2026, 6, 1)]}, {("X", date(2026, 7, 26))})
    assert result["events"] == 1
    assert result["model"]["found_ahead"] == 1
    assert result["model"]["flagged_before_t"] == 1
    assert result["model"]["median_warning_days"] == 35


def test_model_flag_21_days_before_t_is_too_late():
    result = evaluate({"X": [date(2026, 6, 1)]}, {("X", date(2026, 8, 9))})
    assert result["events"] == 1
    assert result["model"]["found_ahead"] == 0
    assert result["model"]["flagged_before_t"] == 1
    assert result["model"]["median_warning_days"] == 21


def test_the_rule_flags_every_event_with_29_days_and_never_30_ahead():
    result = evaluate({"X": [date(2026, 6, 1)]}, set())
    assert result["rule"]["flagged_before_t"] == 1
    assert result["rule"]["found_ahead"] == 0
    assert result["rule"]["median_warning_days"] == 29
    assert result["model"]["found_ahead"] == 0
    assert result["model"]["median_warning_days"] is None


def test_a_return_on_day_89_is_not_an_event():
    # The second streak (from 2026-08-29) would reach 90 days on 2026-11-27, after coverage.
    result = evaluate({"X": [date(2026, 6, 1), date(2026, 8, 29)]}, set(),
                      coverage_end=date(2026, 11, 26))
    assert result["events"] == 0


def test_an_event_too_early_for_30_days_of_warning_is_not_evaluated():
    # T = 2026-05-30 is before the first validation reference (2026-05-03) plus 30 days.
    result = evaluate({"X": [date(2026, 3, 1), date(2026, 8, 1)]}, set(),
                      coverage_end=date(2026, 10, 25))
    assert result["events"] == 0


# --- False alarms of the model and of the rule (PM decision of 2026-12-08) ---------------


def test_a_flag_followed_by_a_purchase_on_day_70_is_a_false_alarm_for_both():
    # Model flag at 41 days without buying; the rule fires on 2026-08-01 (day 61).
    result = evaluate({"X": [date(2026, 6, 1), date(2026, 8, 10)]}, {("X", date(2026, 7, 12))},
                      coverage_end=date(2026, 10, 31))
    assert (result["model"]["flags"], result["model"]["correct_flags"]) == (1, 0)
    assert (result["rule"]["flags"], result["rule"]["correct_flags"]) == (1, 0)


def test_a_flag_followed_by_90_days_without_buying_is_correct():
    result = evaluate({"X": [date(2026, 6, 1)]}, {("X", date(2026, 7, 12))})
    assert (result["model"]["flags"], result["model"]["correct_flags"]) == (1, 1)
    assert (result["rule"]["flags"], result["rule"]["correct_flags"]) == (1, 1)


def test_flagging_everyone_scores_the_share_of_streaks_that_reach_90_days():
    coverage_end = date(2026, 11, 30)
    purchases = {"A": [date(2026, 6, 1)], "B": [date(2026, 6, 1), date(2026, 7, 1)]}
    everyone = {(customer, day) for customer in purchases
                for day in sundays(VALIDATION, coverage_end)}
    result = evaluate(purchases, everyone, coverage_end)
    # Streaks: A from 06-01 (reaches 90), B from 06-01 (returns on day 30), B from 07-01 (reaches 90).
    assert (result["model"]["flags"], result["model"]["correct_flags"]) == (3, 2)


def test_a_flag_on_an_already_lost_customer_is_not_counted():
    # On 2026-09-06 the customer is 97 days without buying: no longer a prediction.
    result = evaluate({"X": [date(2026, 6, 1)]}, {("X", date(2026, 9, 6))})
    assert result["model"]["flags"] == 0


# --- Recent payment delay and usual purchase interval (ADR 0019) -------------------------


def paid_title(number, customer, due, paid):
    return sheet_title(number, customer, due - 30 * DAY, due, paid)


def test_recent_delay_is_the_mean_of_the_last_10_titles_paid_up_to_the_reference():
    features = module("features")
    due = date(2025, 3, 1)
    # Twelve titles paid 1..12 days late, one per week; the reference sees the first eleven.
    titles = [paid_title(n, "A", due + 7 * n * DAY, due + 7 * n * DAY + n * DAY) for n in range(1, 13)]
    reference = due + 7 * 11 * DAY + 11 * DAY
    paid = features.paid_titles(titles)
    # The last ten paid by the reference were 2..11 days late.
    assert features.recent_payment_delay(paid["A"], reference) == pytest.approx(6.5)


def test_an_early_payment_counts_as_no_delay_and_no_paid_title_gives_none():
    features = module("features")
    titles = [paid_title(1, "A", date(2025, 3, 1), date(2025, 2, 25)),
              paid_title(2, "A", date(2025, 4, 1), date(2025, 4, 5)),
              sheet_title(3, "B", date(2025, 3, 1), date(2025, 4, 1), None)]
    paid = features.paid_titles(titles)
    assert features.recent_payment_delay(paid["A"], date(2025, 5, 1)) == pytest.approx(2.0)
    assert features.recent_payment_delay(paid.get("B", []), date(2025, 5, 1)) is None


def test_payments_after_the_reference_are_never_seen():
    features = module("features")
    paid = features.paid_titles([paid_title(1, "A", date(2025, 3, 1), date(2025, 3, 20))])
    assert features.recent_payment_delay(paid["A"], date(2025, 3, 19)) is None


def test_risk_inputs_at_a_sunday():
    features = module("features")
    purchases = {"A": [(date(2025, 1, 1), 100), (date(2025, 1, 11), 100), (date(2025, 1, 25), 100),
                       (date(2025, 6, 1), 100)]}
    receivables = [paid_title(1, "A", date(2025, 2, 10), date(2025, 2, 14)),
                   sheet_title(2, "A", date(2025, 2, 1), date(2025, 3, 3), None)]
    paid = features.paid_titles(receivables)
    titles = features.customer_titles(receivables)
    inputs = features.risk_inputs(purchases, paid, date(2025, 3, 23), titles=titles)
    # Last purchase on 2025-01-25; gaps of 10 and 14 days; the June purchase is not seen yet;
    # title 2 was due on 2025-03-03 and is still unpaid.
    assert inputs == {"A": {"recency_days": 57, "recent_delay_days": 4.0, "usual_interval_days": 12.0,
                            "overdue_title": True}}


def test_an_unpaid_title_is_overdue_only_after_its_due_date():
    features = module("features")
    titles = features.customer_titles([sheet_title(1, "A", date(2025, 3, 1), date(2025, 3, 21), None)])
    assert features.overdue_title(titles["A"], date(2025, 3, 23)) is True
    assert features.overdue_title(titles["A"], date(2025, 3, 21)) is False
    assert features.overdue_title(titles["A"], date(2025, 2, 28)) is False


def test_a_payment_after_the_reference_leaves_the_title_overdue_until_then():
    features = module("features")
    titles = features.customer_titles([sheet_title(1, "A", date(2025, 3, 1), date(2025, 3, 21),
                                                   date(2025, 3, 30))])
    assert features.overdue_title(titles["A"], date(2025, 3, 23)) is True
    assert features.overdue_title(titles["A"], date(2025, 3, 30)) is False


def test_a_title_counts_once_in_its_owning_source_and_needs_a_due_date():
    features = module("features")
    # Issued before October 2026: the spreadsheet owns it; the ERP copy is ignored.
    receivables = [sheet_title(1, "A", date(2025, 3, 1), date(2025, 3, 21), date(2025, 3, 21)),
                   erp_title(1, "A", date(2025, 3, 1), due=date(2025, 3, 5))]
    titles = features.customer_titles(receivables)
    assert features.overdue_title(titles["A"], date(2025, 3, 10)) is False
    no_due = sheet_title(2, "B", date(2025, 3, 1), None, None)
    assert features.overdue_title(features.customer_titles([no_due]).get("B", []), date(2025, 6, 1)) is False


# --- Bands of the early rule with payment delay (ADR 0019) -------------------------------


def inputs(recency, delay=None, interval=None, overdue=False):
    return {"recency_days": recency, "recent_delay_days": delay, "usual_interval_days": interval,
            "overdue_title": overdue}


SIGNALS = {"recency_cutoff": 54, "delay_cutoff": 2, "overdue_title": True, "interval_ratio_cutoff": 5}


@pytest.mark.parametrize(("values", "expected"), [
    (inputs(53, 9.0), "LOW"),
    (inputs(54, 2.1), "HIGH"),
    (inputs(54, 2.0), "MEDIUM"),
    (inputs(60, None), "MEDIUM"),
    (inputs(89, 3.0), "HIGH"),
    (inputs(90, 0.0), "HIGH"),
    (inputs(54, 0.0, overdue=True), "HIGH"),
    (inputs(54, 0.0, interval=10.0), "HIGH"),
    (inputs(50, 0.0, interval=10.0), "LOW"),
    (inputs(60, 0.0, interval=12.0), "MEDIUM"),
    (inputs(53, 0.0, interval=5.0, overdue=True), "LOW"),
])
def test_band_boundaries(values, expected):
    assert module("model").band(values, **SIGNALS) == expected


def test_the_delay_alone_ignores_the_other_signals():
    band = module("model").band
    values = inputs(56, 0.0, interval=5.0, overdue=True)
    assert band(values, recency_cutoff=54, delay_cutoff=2) == "MEDIUM"


@pytest.mark.parametrize(("values", "expected"), [
    (inputs(56, 6.0, interval=5.0, overdue=True), "delay"),
    (inputs(56, 0.0, interval=5.0, overdue=True), "overdue"),
    (inputs(56, 0.0, interval=8.0), "interval"),
    (inputs(56, 0.0, interval=12.0), None),
])
def test_the_first_signal_met_explains_the_high_band(values, expected):
    assert module("model").high_signal(values, delay_cutoff=2, overdue_title=True,
                                       interval_ratio_cutoff=5) == expected


def tiny_model(**overrides):
    model = {
        "version": "churn-delay-test",
        "recency_cutoff_days": 54,
        "delay_cutoff_days": 2,
        "delay_titles": 10,
        "overdue_title": True,
        "interval_ratio_cutoff": 5,
        "probabilities": {"HIGH": 0.5, "MEDIUM": 0.2, "LOW": 0.01},
        "order_coverage_start": "2025-01-01",
        "payment_coverage_start": "2025-01-01",
    }
    return model | overrides


def test_probability_is_the_training_rate_of_the_band_and_a_lost_customer_is_certain():
    model = module("model").ChurnModel.from_dict(tiny_model())
    assert model.predict(inputs(56, 6.0)).probability == 0.5
    assert model.predict(inputs(56, 0.0)).probability == 0.2
    overdue = model.predict(inputs(56, 0.0, overdue=True))
    assert (overdue.probability, overdue.band) == (0.5, "HIGH")
    assert overdue.reason == "Está há 56 dias sem comprar e tem título vencido sem pagamento."
    assert model.predict(inputs(10, 6.0)).probability == 0.01
    lost = model.predict(inputs(95, 0.0))
    assert (lost.probability, lost.band) == (1.0, "HIGH")


# --- Main reason in plain Portuguese (RN-20) ---------------------------------------------


@pytest.mark.parametrize(("band", "values", "expected"), [
    ("HIGH", inputs(56, 6.0, 12.0),
     "Está há 56 dias sem comprar e pagou os últimos títulos com 6 dias de atraso, em média."),
    ("HIGH", inputs(54, 2.5), "Está há 54 dias sem comprar e pagou os últimos títulos com "
                              "2,5 dias de atraso, em média."),
    ("MEDIUM", inputs(56, 0.0, 12.0), "Está há 56 dias sem comprar; costumava comprar a cada 12 dias."),
    ("MEDIUM", inputs(56, None, None), "Está há 56 dias sem comprar."),
    ("LOW", inputs(5, 0.0, 11.4), "Último pedido há 5 dias; costuma comprar a cada 11 dias."),
    ("LOW", inputs(1, None, None), "Último pedido há 1 dia."),
    ("HIGH", inputs(95, 0.0, 12.0), "Está há 95 dias sem comprar e já passou do prazo de 90 dias."),
])
def test_reason_templates(band, values, expected):
    assert module("reasons").main_reason(values, band) == expected


@pytest.mark.parametrize(("signal", "values", "expected"), [
    ("overdue", inputs(56, 0.0, 12.0, overdue=True),
     "Está há 56 dias sem comprar e tem título vencido sem pagamento."),
    ("interval", inputs(56, 0.0, 8.0), "Está há 56 dias sem comprar, 7 vezes o seu intervalo "
                                       "habitual de 8 dias."),
    ("interval", inputs(57, 0.0, 10.0), "Está há 57 dias sem comprar, 5,7 vezes o seu intervalo "
                                        "habitual de 10 dias."),
])
def test_high_reason_names_the_signal(signal, values, expected):
    assert module("reasons").main_reason(values, "HIGH", signal) == expected


def test_one_day_of_delay_is_singular():
    reason = module("reasons").main_reason(inputs(60, 1.0), "HIGH")
    assert reason == "Está há 60 dias sem comprar e pagou os últimos títulos com 1 dia de atraso, em média."



# --- Scoring week, history threshold and coverage ----------------------------------------


def test_scoring_week_is_monday_in_recife_with_features_on_the_sunday_before():
    scoring_week = module("scoring").scoring_week
    assert scoring_week(datetime(2026, 12, 9, 15, tzinfo=timezone.utc)) == (
        date(2026, 12, 6), datetime(2026, 12, 7, 3, tzinfo=timezone.utc))
    # Monday 02:30 UTC is still Sunday 23:30 in Recife: the previous week.
    assert scoring_week(datetime(2026, 12, 7, 2, 30, tzinfo=timezone.utc)) == (
        date(2026, 11, 29), datetime(2026, 11, 30, 3, tzinfo=timezone.utc))


def test_a_manual_reference_must_be_a_sunday():
    week_of = module("scoring").week_of
    assert week_of(date(2026, 12, 6)) == datetime(2026, 12, 7, 3, tzinfo=timezone.utc)
    with pytest.raises(ValueError, match="Sunday"):
        week_of(date(2026, 12, 5))


def test_scoring_refuses_when_receivables_are_not_synchronized_after_the_reference():
    ensure_complete = module("scoring").ensure_complete
    with pytest.raises(ValueError, match="coverage"):
        ensure_complete(date(2026, 12, 6), date(2026, 12, 6))
    with pytest.raises(ValueError, match="coverage"):
        ensure_complete(None, date(2026, 12, 6))
    ensure_complete(date(2026, 12, 7), date(2026, 12, 6))


def test_scoring_writes_active_customers_with_history_and_skips_the_rest():
    scoring = module("scoring")
    ChurnModel = module("model").ChurnModel
    reference = date(2026, 12, 6)
    orders = [
        line("OLD", date(2026, 6, 1), 1),
        line("GONE", date(2026, 6, 1), 2),
        # Exactly 90 days before the reference: enough history.
        line("EDGE", reference - 90 * DAY, 3),
        line("LATE", date(2026, 6, 1), 4),
        line("LATE", date(2026, 9, 15), 5),
    ]
    titles = [erp_title(10, "OLD", date(2026, 11, 1)), erp_title(11, "NEW", reference - 30 * DAY),
              # Pays on time, but the September title is still open past its due date.
              sheet_title(12, "LATE", date(2026, 6, 1), date(2026, 7, 1), date(2026, 7, 1)),
              sheet_title(13, "LATE", date(2026, 9, 15), date(2026, 10, 15), None)]
    customers = [
        {"code": "LATE", "status": "ACTIVE"},
        {"code": "OLD", "status": "ACTIVE"},
        {"code": "NEW", "status": "ACTIVE"},
        {"code": "NEVER", "status": "ACTIVE"},
        {"code": "EDGE", "status": "ACTIVE"},
        {"code": "GONE", "status": "INACTIVE"},
    ]
    rows, skipped = scoring.score_customers(
        ChurnModel.from_dict(tiny_model()), customers, orders, titles, reference)

    assert [row["customer_code"] for row in rows] == ["EDGE", "LATE", "OLD"]
    for row in rows:
        assert 0 <= row["probability"] <= 1
        assert row["band"] in {"HIGH", "MEDIUM", "LOW"}
        assert row["main_reason"].strip()
    assert skipped == ["NEVER", "NEW"]
    # EDGE is 90 days without buying: already lost, kept HIGH so it never leaves the list.
    edge = next(row for row in rows if row["customer_code"] == "EDGE")
    assert (edge["band"], edge["probability"]) == ("HIGH", 1.0)
    assert edge["main_reason"] == "Está há 90 dias sem comprar e já passou do prazo de 90 dias."
    late = next(row for row in rows if row["customer_code"] == "LATE")
    assert (late["band"], late["probability"]) == ("HIGH", 0.5)
    assert late["main_reason"] == "Está há 82 dias sem comprar e tem título vencido sem pagamento."


# --- Training and chronological validation -----------------------------------------------


# --- Training and chronological validation -----------------------------------------------


def synthetic_history(late_churners=True):
    """Loyal customers buy every 14 days and pay on time; churners stop on staggered dates and
    pay 5 days late, except one in five, who pays on time. Every purchase has a title due 20
    days later."""
    orders, titles, number = [], [], 0
    end = date(2026, 11, 30)
    for index in range(60):
        code = f"C{index:02d}"
        churner = index % 2 == 1 and (late_churners or index <= 21)
        stop = date(2025, 3, 1) + (index * 14) * DAY if churner else end
        delay = 5 if churner and index % 10 != 9 else 0
        day = date(2025, 1, 2) + (index % 7) * DAY
        while day <= stop:
            number += 1
            due = day + 20 * DAY
            paid = due + delay * DAY
            if day < date(2026, 10, 1):
                orders.append(line(code, day, number, 1000 + index))
                titles.append(sheet_title(number, code, day, due, paid if paid <= end else None))
            else:
                titles.append(erp_title(number, code, day, 1000 + index, order=number, due=due,
                                        paid=paid if paid <= end else None))
            day += 14 * DAY
    return orders, titles


def train(**overrides):
    training = module("training")
    orders, titles = synthetic_history(overrides.pop("late_churners", True))
    options = {
        "order_coverage_start": date(2025, 1, 1), "order_coverage_end": date(2026, 11, 30),
        "payment_coverage_start": date(2025, 1, 1), "payment_coverage_end": date(2026, 11, 30),
        "validation_month": date(2026, 5, 1), "version": "churn-delay-test",
    } | overrides
    return training.train_and_validate(orders, titles, **options)


def test_training_ends_before_validation_and_the_model_stores_its_cut_offs():
    model, report = train()
    last = date.fromisoformat(report["training_last_reference"])
    first = date.fromisoformat(report["validation_first_reference"])
    assert last == date(2026, 4, 26) and report["training_coverage_end"] == "2026-04-30"
    assert first == date(2026, 5, 3) and first.weekday() == 6
    assert date.fromisoformat(report["training_first_reference"]) == date(2025, 3, 2)
    assert model["version"] == "churn-delay-test"
    assert model["kind"] == "early-recency-signals"
    assert (model["recency_cutoff_days"], model["delay_cutoff_days"], model["delay_titles"]) == (54, 2, 10)
    assert (model["overdue_title"], model["interval_ratio_cutoff"]) == (True, 5)
    assert (report["overdue_title"], report["interval_ratio_cutoff"]) == (True, 5)
    assert set(model["probabilities"]) == {"HIGH", "MEDIUM", "LOW"}
    assert all(0 <= value <= 1 for value in model["probabilities"].values())
    assert report["probabilities"] == model["probabilities"]


def test_the_delay_cut_off_is_the_team_choice_and_the_delay_alone_is_reported_at_1_and_2_days():
    model, report = train(delay_cutoff=1)
    assert model["delay_cutoff_days"] == report["delay_cutoff_days"] == 1
    rows = report["delay_only"]
    assert [row["delay_cutoff_days"] for row in rows] == [1, 2]
    for row in rows:
        for period in ("training", "validation"):
            assert {"events", "found_ahead", "flags", "correct_flags", "precision",
                    "alerts_per_week", "median_warning_days"} <= set(row[period])


def test_training_report_compares_the_proposal_with_the_rule():
    _, report = train()
    assert report["events"] > 0
    for method in ("model", "rule_weekly", "early_alert"):
        assert {"found_ahead", "flagged_before_t", "median_warning_days", "flags",
                "correct_flags", "precision", "alerts_per_week"} <= set(report[method])
    assert {"found_ahead", "flags", "correct_flags", "precision"} <= set(report["rule"])
    assert report["rule"]["found_ahead"] == report["rule_weekly"]["found_ahead"] == 0
    # Churners pay late, loyal customers on time: the proposal finds them early.
    assert report["model"]["found_ahead"] / report["events"] >= 0.7
    assert report["early_alert"]["found_ahead"] == report["events"]
    assert isinstance(report["goal_met"], bool)
    assert {"first_half", "second_half", "training", "training_first_half", "training_second_half"} <= set(report)
    for half in ("training_first_half", "training_second_half"):
        assert {"model", "rule"} <= set(report[half])


def test_the_all_variable_models_are_trained_and_reported():
    _, report = train()
    for name in ("logistic_regression", "gradient_boosting"):
        baseline = report["baselines"][name]
        assert 0 < baseline["high_cutoff"] <= 1
        assert {"found_ahead", "flags", "precision", "alerts_per_week"} <= set(baseline["validation"])


def test_baseline_cutoff_maximises_early_events_without_losing_precision_to_the_rule():
    choose = module("training").choose_high_cutoff
    candidates = [
        {"threshold": 0.2, "found_ahead": 9, "precision": 0.40},
        {"threshold": 0.4, "found_ahead": 7, "precision": 0.60},
        {"threshold": 0.5, "found_ahead": 7, "precision": 0.65},
        {"threshold": 0.8, "found_ahead": 3, "precision": 0.90},
    ]
    assert choose(candidates, rule_precision=0.55) == 0.5


def test_baseline_cutoff_falls_back_to_the_best_precision_when_none_matches_the_rule():
    choose = module("training").choose_high_cutoff
    candidates = [
        {"threshold": 0.3, "found_ahead": 9, "precision": 0.30},
        {"threshold": 0.6, "found_ahead": 4, "precision": 0.45},
        {"threshold": 0.7, "found_ahead": 2, "precision": 0.45},
    ]
    assert choose(candidates, rule_precision=0.55) == 0.7


def test_training_refuses_coverage_without_validation_events():
    with pytest.raises(ValueError, match="validation event"):
        # Every churner stops in 2025: the validation period has no churn event.
        train(late_churners=False)


# --- The train command writes nothing when it refuses (spec: chronological training) ------


def run_train(monkeypatch, tmp_path, capsys, *, clean_sync, coverage_end="2026-11-30",
              validation_month="2026-05", late_churners=True, extra=()):
    cli = module("__main__")
    orders, titles = synthetic_history(late_churners)
    monkeypatch.setattr(cli, "read_snapshot", lambda url: (orders, titles, clean_sync))
    monkeypatch.setenv("DATABASE_URL", "postgresql://synthetic@localhost/unused")
    model, report = tmp_path / "model.json", tmp_path / "report.json"
    monkeypatch.setattr("sys.argv", [
        "churn_model", "train",
        "--order-coverage-start", "2025-01-01", "--order-coverage-end", coverage_end,
        "--payment-coverage-start", "2025-01-01", "--payment-coverage-end", coverage_end,
        "--validation-month", validation_month, "--version", "churn-delay-test",
        "--model-output", str(model), "--report-output", str(report), *extra,
    ])
    code = cli.main()
    return code, capsys.readouterr().err, model.exists() or report.exists(), model


def test_train_command_writes_the_model_and_the_report(monkeypatch, tmp_path, capsys):
    code, error, written, model = run_train(monkeypatch, tmp_path, capsys,
                                            clean_sync=date(2026, 12, 8), extra=("--delay-cutoff", "1"))
    assert (code, written) == (0, True), error
    assert json.loads(model.read_text(encoding="utf-8"))["delay_cutoff_days"] == 1


def test_train_command_without_training_rows_writes_nothing(monkeypatch, tmp_path, capsys):
    # Validation from February 2025: no reference before it has a complete 90-day label.
    code, error, written, _ = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8),
                                        validation_month="2025-02")
    assert (code, written) == (1, False)
    assert error.strip()


def test_train_command_without_validation_events_writes_nothing(monkeypatch, tmp_path, capsys):
    code, error, written, _ = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8),
                                        late_churners=False)
    assert (code, written) == (1, False)
    assert "validation event" in error


def test_train_command_refuses_coverage_beyond_the_last_clean_receivable_sync(
    monkeypatch, tmp_path, capsys,
):
    code, error, written, _ = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8),
                                        coverage_end="2026-12-08")
    assert (code, written) == (1, False)
    assert "2026-12-07" in error and "coverage" in error.lower()
