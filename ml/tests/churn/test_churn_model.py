"""F26 / US-026 (#25): churn model training, validation against the 60-day rule, and scoring.

Synthetic data only. Dates are Recife calendar days.
"""

import csv
import importlib
import math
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


# --- Bands and cut-offs ------------------------------------------------------------------


def test_band_boundaries():
    band = module("model").band
    assert [band(p, high=0.60, medium=0.30) for p in (0.60, 0.59, 0.30, 0.29)] == [
        "HIGH", "MEDIUM", "MEDIUM", "LOW"]


def test_high_cutoff_maximises_early_events_without_losing_precision_to_the_rule():
    choose = module("training").choose_high_cutoff
    candidates = [
        {"threshold": 0.2, "found_ahead": 9, "precision": 0.40},
        {"threshold": 0.4, "found_ahead": 7, "precision": 0.60},
        {"threshold": 0.5, "found_ahead": 7, "precision": 0.65},
        {"threshold": 0.8, "found_ahead": 3, "precision": 0.90},
    ]
    assert choose(candidates, rule_precision=0.55) == 0.5


def test_high_cutoff_falls_back_to_the_best_precision_when_none_matches_the_rule():
    choose = module("training").choose_high_cutoff
    candidates = [
        {"threshold": 0.3, "found_ahead": 9, "precision": 0.30},
        {"threshold": 0.6, "found_ahead": 4, "precision": 0.45},
        {"threshold": 0.7, "found_ahead": 2, "precision": 0.45},
    ]
    assert choose(candidates, rule_precision=0.55) == 0.7


def test_medium_cutoff_is_the_training_churn_rate_capped_at_the_high_cutoff():
    medium = module("training").medium_cutoff
    assert medium(base_rate=0.25, high=0.6) == 0.25
    assert medium(base_rate=0.7, high=0.6) == 0.6


# --- Main reason in plain Portuguese -----------------------------------------------------


def test_reason_for_a_drop_in_purchases():
    main_reason = module("reasons").main_reason
    reason = main_reason(
        {"purchase_value_change_pct_3m": "-60.000000", "recency_days": 20},
        {"purchase_value_change_pct_3m": 2.0, "recency_days": 0.5},
        "HIGH",
        {"purchase_value_change_pct_3m": -1.0, "recency_days": 0.5},
    )
    assert reason == "Comprou 60% menos nos últimos 3 meses."


def test_reason_for_a_low_risk_customer_is_the_strongest_protection():
    main_reason = module("reasons").main_reason
    reason = main_reason(
        {"recency_days": 5, "purchase_count_3m": 4},
        {"recency_days": -1.5, "purchase_count_3m": -0.2},
        "LOW",
        {"recency_days": -1.5, "purchase_count_3m": 0.2},
    )
    assert reason == "Último pedido há 5 dias."


def test_a_missing_variable_is_never_the_reason():
    main_reason = module("reasons").main_reason
    reason = main_reason(
        {"payment_delay_mean_days_12m": None, "recency_days": 75},
        {"payment_delay_mean_days_12m": 3.0, "recency_days": 0.4},
        "HIGH",
        {"payment_delay_mean_days_12m": 0.0, "recency_days": 0.4},
    )
    assert reason == "Último pedido há 75 dias."


def test_a_rise_in_purchases_is_never_a_high_risk_reason():
    # The model weighted the rise toward risk; it reads against risk, so it cannot explain HIGH.
    reason = module("reasons").main_reason(
        {"purchase_value_change_pct_6m": "414.000000", "purchase_count_12m": 8, "recency_days": 20},
        {"purchase_value_change_pct_6m": 2.0, "purchase_count_12m": 0.5, "recency_days": 0.1},
        "HIGH",
        {"purchase_value_change_pct_6m": 3.0, "purchase_count_12m": -1.0, "recency_days": -0.5},
    )
    assert reason == "Fez 8 pedidos nos últimos 12 meses."


def test_a_late_payment_is_never_a_low_risk_reason():
    reason = module("reasons").main_reason(
        {"payment_delay_max_days_12m": 7, "purchase_count_12m": 30, "recency_days": 3},
        {"payment_delay_max_days_12m": -1.0, "purchase_count_12m": -0.4, "recency_days": 0.2},
        "LOW",
        {"payment_delay_max_days_12m": -0.5, "purchase_count_12m": 1.0, "recency_days": -0.2},
    )
    assert reason == "Fez 30 pedidos nos últimos 12 meses."


def test_days_since_the_last_order_when_no_variable_reads_toward_risk():
    reason = module("reasons").main_reason(
        {"purchase_value_change_pct_3m": "50.000000", "recency_days": 10},
        {"purchase_value_change_pct_3m": 1.0, "recency_days": -0.3},
        "HIGH",
        {"purchase_value_change_pct_3m": 1.0, "recency_days": -1.0},
    )
    assert reason == "Último pedido há 10 dias."


@pytest.mark.parametrize(("features", "contributions", "expected"), [
    ({"purchase_count_6m": 1}, {"purchase_count_6m": 1.0}, "Fez 1 pedido nos últimos 6 meses."),
    ({"purchase_count_3m": 0}, {"purchase_count_3m": 1.0}, "Fez 0 pedidos nos últimos 3 meses."),
    ({"late_payment_pct_12m": "40.000000"}, {"late_payment_pct_12m": 1.0},
     "Pagou 40% dos títulos com atraso nos últimos 12 meses."),
    ({"purchase_value_change_pct_12m": "25.000000"}, {"purchase_value_change_pct_12m": -1.0},
     "Comprou 25% mais nos últimos 12 meses."),
    ({"recency_days": 1}, {"recency_days": -1.0}, "Último pedido há 1 dia."),
])
def test_reason_templates(features, contributions, expected):
    band = "LOW" if min(contributions.values()) < 0 else "HIGH"
    # Each value reads in the band's direction: fewer orders and more late titles than usual
    # toward risk, a rise in purchases and a recent order against it.
    reads_toward_risk = {"purchase_count_6m": -1.0, "purchase_count_3m": -1.0,
                         "late_payment_pct_12m": 1.0, "purchase_value_change_pct_12m": 1.0,
                         "recency_days": -1.0}
    deviations = {name: reads_toward_risk[name] for name in features}
    assert module("reasons").main_reason(features, contributions, band, deviations) == expected


# --- Model artifact scoring --------------------------------------------------------------


def tiny_model(**overrides):
    model = {
        "version": "churn-logreg-test",
        "intercept": -1.0,
        "features": [
            {"name": "recency_days", "transform": "identity", "median": 10.0,
             "mean": 30.0, "scale": 10.0, "coefficient": 1.0},
            {"name": "purchase_value_cents_3m", "transform": "log1p", "median": 0.0,
             "mean": 0.0, "scale": 1.0, "coefficient": 0.0},
            {"name": "payment_delay_mean_days_12m", "transform": "identity", "median": 2.0,
             "mean": 2.0, "scale": 1.0, "coefficient": 5.0},
        ],
        "cutoffs": {"high": 0.6, "medium": 0.3},
        "order_coverage_start": "2025-01-01",
        "payment_coverage_start": "2025-01-01",
    }
    return model | overrides


def test_model_probability_band_and_reason():
    ChurnModel = module("model").ChurnModel
    prediction = ChurnModel.from_dict(tiny_model()).predict(
        {"recency_days": 60, "purchase_value_cents_3m": 0, "payment_delay_mean_days_12m": None})
    # z = (60 - 30) / 10 = 3; the missing delay takes the median, which contributes nothing.
    assert prediction.probability == pytest.approx(1 / (1 + math.exp(-(3 - 1))))
    assert prediction.band == "HIGH"
    assert prediction.reason == "Último pedido há 60 dias."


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
    ]
    titles = [erp_title(10, "OLD", date(2026, 11, 1)), erp_title(11, "NEW", reference - 30 * DAY)]
    customers = [
        {"code": "OLD", "status": "ACTIVE"},
        {"code": "NEW", "status": "ACTIVE"},
        {"code": "NEVER", "status": "ACTIVE"},
        {"code": "EDGE", "status": "ACTIVE"},
        {"code": "GONE", "status": "INACTIVE"},
    ]
    rows, skipped = scoring.score_customers(
        ChurnModel.from_dict(tiny_model()), customers, orders, titles, reference)

    assert [row["customer_code"] for row in rows] == ["EDGE", "OLD"]
    for row in rows:
        assert 0 <= row["probability"] <= 1
        assert row["band"] in {"HIGH", "MEDIUM", "LOW"}
        assert row["main_reason"].strip()
    assert skipped == ["NEVER", "NEW"]


# --- Training and chronological validation -----------------------------------------------


def synthetic_history(late_churners=True):
    """Loyal customers buy every 14 days; churners stop on staggered dates."""
    orders, titles, number = [], [], 0
    end = date(2026, 11, 30)
    for index in range(60):
        code = f"C{index:02d}"
        churner = index % 2 == 1 and (late_churners or index <= 21)
        stop = date(2025, 3, 1) + (index * 14) * DAY if churner else end
        day = date(2025, 1, 2) + (index % 7) * DAY
        while day <= stop:
            number += 1
            if day < date(2026, 10, 1):
                orders.append(line(code, day, number, 1000 + index))
            else:
                titles.append(erp_title(number, code, day, 1000 + index, order=number))
            day += 14 * DAY
    return orders, titles


def train(**overrides):
    training = module("training")
    orders, titles = synthetic_history(overrides.pop("late_churners", True))
    options = {
        "order_coverage_start": date(2025, 1, 1), "order_coverage_end": date(2026, 11, 30),
        "payment_coverage_start": date(2025, 1, 1), "payment_coverage_end": date(2026, 11, 30),
        "validation_month": date(2026, 5, 1), "version": "churn-logreg-test",
    } | overrides
    return training.train_and_validate(orders, titles, **options)


def test_training_uses_only_rows_labelled_before_validation():
    model, report = train()
    last = date.fromisoformat(report["training_last_reference"])
    first = date.fromisoformat(report["validation_first_reference"])
    assert last + 90 * DAY < date(2026, 5, 1)
    assert first == date(2026, 5, 3) and first.weekday() == 6
    assert model["version"] == "churn-logreg-test"
    assert 0 < model["cutoffs"]["medium"] <= model["cutoffs"]["high"] < 1
    assert report["cutoffs"] == model["cutoffs"]


def test_training_report_compares_the_model_with_the_rule():
    _, report = train()
    assert report["events"] > 0
    for method in ("model", "rule"):
        assert {"found_ahead", "flagged_before_t", "median_warning_days",
                "flags", "correct_flags"} <= set(report[method])
    assert report["rule"]["found_ahead"] == 0
    assert report["model"]["found_ahead"] / report["events"] >= 0.7
    assert isinstance(report["goal_met"], bool)
    thresholds = report["thresholds"]
    assert thresholds and {"threshold", "found_ahead", "precision"} <= set(thresholds[0])
    assert report["cutoffs"]["high"] in [row["threshold"] for row in thresholds]
    assert {"first_half", "second_half"} <= set(report)


def test_training_refuses_coverage_without_validation_events():
    with pytest.raises(ValueError, match="validation event"):
        # Every churner stops in 2025: the validation period has no churn event.
        train(late_churners=False)


# --- The train command writes nothing when it refuses (spec: chronological training) ------


def run_train(monkeypatch, tmp_path, capsys, *, clean_sync, coverage_end="2026-11-30",
              validation_month="2026-05", late_churners=True):
    cli = module("__main__")
    orders, titles = synthetic_history(late_churners)
    monkeypatch.setattr(cli, "read_snapshot", lambda url: (orders, titles, clean_sync))
    monkeypatch.setenv("DATABASE_URL", "postgresql://synthetic@localhost/unused")
    model, report = tmp_path / "model.json", tmp_path / "report.json"
    monkeypatch.setattr("sys.argv", [
        "churn_model", "train",
        "--order-coverage-start", "2025-01-01", "--order-coverage-end", coverage_end,
        "--payment-coverage-start", "2025-01-01", "--payment-coverage-end", coverage_end,
        "--validation-month", validation_month, "--version", "churn-logreg-test",
        "--model-output", str(model), "--report-output", str(report),
    ])
    code = cli.main()
    return code, capsys.readouterr().err, model.exists() or report.exists()


def test_train_command_writes_the_model_and_the_report(monkeypatch, tmp_path, capsys):
    code, error, written = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8))
    assert (code, written) == (0, True), error


def test_train_command_without_training_rows_writes_nothing(monkeypatch, tmp_path, capsys):
    # Validation from February 2025: no reference before it has a complete 90-day label.
    code, error, written = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8),
                                     validation_month="2025-02")
    assert (code, written) == (1, False)
    assert error.strip()


def test_train_command_without_validation_events_writes_nothing(monkeypatch, tmp_path, capsys):
    code, error, written = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8),
                                     late_churners=False)
    assert (code, written) == (1, False)
    assert "validation event" in error


def test_train_command_refuses_coverage_beyond_the_last_clean_receivable_sync(
    monkeypatch, tmp_path, capsys,
):
    code, error, written = run_train(monkeypatch, tmp_path, capsys, clean_sync=date(2026, 12, 8),
                                     coverage_end="2026-12-08")
    assert (code, written) == (1, False)
    assert "2026-12-07" in error and "coverage" in error.lower()
