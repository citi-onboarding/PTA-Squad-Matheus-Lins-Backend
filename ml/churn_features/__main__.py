"""Command-line export of the F26 churn training dataset."""

import argparse
import os
import sys
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile

from psycopg2 import Error as DatabaseError

from churn_features import export_dataset, order_coverage_limit
from churn_features.postgres import read_snapshot


def write_output(path: Path, data: bytes) -> None:
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temporary_path = Path(temp.name)
        try:
            temp.write(data)
            temp.close()
            temporary_path.replace(path)
        finally:
            temporary_path.unlink(missing_ok=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--order-coverage-start", type=date.fromisoformat, required=True)
    parser.add_argument("--order-coverage-end", type=date.fromisoformat, required=True)
    parser.add_argument("--payment-coverage-start", type=date.fromisoformat, required=True)
    parser.add_argument("--payment-coverage-end", type=date.fromisoformat, required=True)
    parser.add_argument("--validation-month", type=lambda value: date.fromisoformat(f"{value}-01"), required=True)
    parser.add_argument("--target-days", type=int, default=90)
    parser.add_argument("--output", type=Path, required=True)
    options = vars(parser.parse_args())
    output = options.pop("output")

    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        parser.error("Set DATABASE_URL to the authorized portal database connection URI.")

    try:
        orders, titles, clean_receivable_sync = read_snapshot(database_url)
    except (DatabaseError, ValueError):
        print("Unable to read the authorized portal PostgreSQL snapshot.", file=sys.stderr)
        return 1

    limit = order_coverage_limit(clean_receivable_sync)
    if options["order_coverage_end"] > limit:
        print(
            f"Order coverage cannot extend beyond {limit.isoformat()}: legacy orders end on "
            "2026-09-30 and ERP receivables are complete only up to the day before the last "
            "clean receivable sync.",
            file=sys.stderr,
        )
        return 1

    try:
        data = export_dataset(orders, titles, **options)
        write_output(output, data)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    except OverflowError:
        print("The target horizon exceeds the supported calendar range.", file=sys.stderr)
        return 1
    except OSError:
        print("Unable to write the output CSV.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
