"""Train and validate the churn model, or score the active customers of the current week.

  python -m churn_model score [--reference-date YYYY-MM-DD] [--model PATH]
  python -m churn_model train --order-coverage-start ... --model-output PATH --report-output PATH

Both read DATABASE_URL from the environment and never print it.
"""

import argparse
import json
import os
import sys
from datetime import date, datetime, timezone
from pathlib import Path

from psycopg2 import Error as DatabaseError

from churn_features import ensure_order_coverage
from churn_features.postgres import read_snapshot
from churn_model.model import DEFAULT_MODEL, ChurnModel
from churn_model.postgres import append_risks, read_customers
from churn_model.scoring import ensure_complete, score_customers, scoring_week, week_of


def score(database_url: str, options: argparse.Namespace) -> int:
    try:
        model = ChurnModel.load(options.model)
    except (OSError, ValueError, KeyError):
        print("Unable to load the trained churn model.", file=sys.stderr)
        return 1
    if options.reference_date is None:
        reference, calculated_at = scoring_week(datetime.now(timezone.utc))
    else:
        reference, calculated_at = options.reference_date, week_of(options.reference_date)

    orders, titles, clean_receivable_sync = read_snapshot(database_url)
    ensure_complete(clean_receivable_sync, reference)
    rows, skipped = score_customers(model, read_customers(database_url), orders, titles, reference)
    for code in skipped:
        print(f"skipped {code}: insufficient history (first invoiced purchase under 90 days)")
    written = append_risks(database_url, calculated_at, model.version, rows)
    print(
        f"Scored week {calculated_at.isoformat()} (features at {reference.isoformat()}, "
        f"model {model.version}): {written} rows written, {len(rows) - written} already present, "
        f"{len(skipped)} skipped",
    )
    return 0


def train(database_url: str, options: argparse.Namespace) -> int:
    from churn_model.training import train_and_validate

    orders, titles, clean_receivable_sync = read_snapshot(database_url)
    ensure_order_coverage(options.order_coverage_end, clean_receivable_sync)
    model, report = train_and_validate(
        orders, titles,
        order_coverage_start=options.order_coverage_start,
        order_coverage_end=options.order_coverage_end,
        payment_coverage_start=options.payment_coverage_start,
        payment_coverage_end=options.payment_coverage_end,
        validation_month=options.validation_month,
        version=options.version,
        delay_cutoff=options.delay_cutoff,
    )
    options.model_output.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    options.report_output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Model {options.version}: {report['events']} validation events, goal met: {report['goal_met']}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    scoring = commands.add_parser("score", help="write this week's ChurnRisk rows")
    scoring.add_argument("--reference-date", type=date.fromisoformat,
                         help="the Sunday whose features are scored (default: the last Sunday)")
    scoring.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    training = commands.add_parser("train", help="train and validate against the 60-day rule")
    for name in ("order-coverage-start", "order-coverage-end", "payment-coverage-start", "payment-coverage-end"):
        training.add_argument(f"--{name}", type=date.fromisoformat, required=True)
    training.add_argument("--validation-month", type=lambda value: date.fromisoformat(f"{value}-01"),
                          required=True)
    training.add_argument("--version", required=True)
    training.add_argument("--delay-cutoff", type=float, default=2,
                          help="days of recent payment delay above which the band is HIGH (ADR 0019)")
    training.add_argument("--model-output", type=Path, required=True)
    training.add_argument("--report-output", type=Path, required=True)
    options = parser.parse_args()

    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        parser.error("Set DATABASE_URL to the authorized portal database connection URI.")
    try:
        return (score if options.command == "score" else train)(database_url, options)
    except DatabaseError:
        print("Unable to read or write the portal PostgreSQL database.", file=sys.stderr)
        return 1
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
