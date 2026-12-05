"""F26 / US-026: exercise the export against the migrated portal schema."""

import csv
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

import pytest

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture(scope="module")
def portal_reader():
    url = os.environ.get("F26_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set F26_TEST_DATABASE_URL to an empty disposable PostgreSQL database")
    parts = urlsplit(url)
    assert parts.path == "/f26_churn_test", "Use the dedicated disposable database"

    options = parse_qsl(parts.query, keep_blank_values=True)
    if any(key == "sslpassword" for key, _ in options):
        raise ValueError("The disposable fixture does not accept SSL key passwords in its URI.")
    auth = dict(options)
    env = os.environ.copy()
    for field, variable, authority_value in (
        ("user", "PGUSER", parts.username),
        ("password", "PGPASSWORD", parts.password),
    ):
        if field in auth:
            env[variable] = auth[field]
        elif authority_value is not None:
            env[variable] = unquote(authority_value)
    safe_query = urlencode([(key, value) for key, value in options if key not in {"user", "password"}])
    host = parts.netloc.rsplit("@", 1)[-1]
    connection = parts._replace(netloc=host, query=safe_query)

    def psql(statement):
        try:
            return subprocess.run(
                ["psql", urlunsplit(connection), "-XqAt", "-v", "ON_ERROR_STOP=1"],
                input=statement, text=True, capture_output=True, check=True, env=env,
            ).stdout.strip()
        except (subprocess.CalledProcessError, OSError):
            raise RuntimeError("PostgreSQL fixture command failed.") from None

    assert psql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public';") == "0"
    try:
        subprocess.run(
            [str(ROOT / "node_modules/.bin/prisma"), "migrate", "deploy"],
            cwd=ROOT, env=os.environ | {"DATABASE_URL": url}, capture_output=True, check=True,
        )
    except (subprocess.CalledProcessError, OSError):
        raise RuntimeError("PostgreSQL fixture migration failed.") from None
    psql("""
        BEGIN;
        INSERT INTO "Customer"
            (code, "legalName", cnpj, city, state, segment, "creditLimitCents",
             "sellerCode", "registeredAt", status, "erpUpdatedAt", "syncedAt")
        VALUES
            ('SYN-A', 'Synthetic A', 'test', 'test', 'PE', 'segment-a', 0,
             'TEST', '2025-01-01', 'INACTIVE', '2026-10-02', '2026-10-02'),
            ('SYN-B', 'Synthetic B', 'test', 'test', 'PE', 'segment-b', 0,
             'TEST', '2025-01-01', 'ACTIVE', '2026-10-02', '2026-10-02');
        INSERT INTO "Product"
            (code, description, category, unit, "listPriceCents", active, "erpUpdatedAt", "syncedAt")
        VALUES ('P1', 'Synthetic', 'test', 'un', 100, true, '2026-10-02', '2026-10-02');
        INSERT INTO "User" (name, email, "passwordHash", role)
        VALUES ('Synthetic', 'f26@example.invalid', 'fixture', 'SELLER');
        INSERT INTO "LegacyOrderLine"
            ("orderNumber", "rowNumber", "orderedAt", "customerCode", "sellerCode", "productCode",
             quantity, "unitPriceCents", "totalCents", status, "rowText", "updatedAt")
        VALUES
            (1, 1, '2025-06-01 03:00', 'SYN-A', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-10-02'),
            (2, 2, '2026-05-31 22:00', 'SYN-A', 'TEST', 'P1', 1, 400, 400, 'INVOICED', '', '2026-10-02'),
            (3, 3, '2026-05-31 23:00', 'SYN-A', 'TEST', 'P1', 1, 900, 900, 'CANCELLED', '', '2026-10-02'),
            (4, 4, '2026-08-29 03:00', 'SYN-A', 'TEST', 'P1', 1, 100, 100, 'CANCELLED', '', '2026-10-02'),
            (5, 5, '2025-06-01 03:00', 'SYN-B', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-10-02'),
            (6, 6, '2026-08-30 02:59', 'SYN-B', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-10-02');
        INSERT INTO "Order"
            ("customerCode", "sellerUserId", status, "totalCents", "erpOrderNumber", "createdAt", "updatedAt")
        SELECT 'SYN-A', id, 'SENT_TO_ERP', 200, 7001, '2026-06-01 03:00', '2026-06-01 03:00'
        FROM "User" WHERE email = 'f26@example.invalid';
        INSERT INTO "Receivable"
            (number, "customerCode", "erpOrderNumber", installment, "amountCents", "issuedAt", "dueAt",
             "paidAt", status, source, "syncedAt")
        VALUES
            (1, 'SYN-A', null, '1', 100, '2026-05-01 03:00', '2026-05-29 03:00',
             '2026-06-01 02:59', 'PAID', 'SPREADSHEET', '2026-10-02'),
            (2, 'SYN-A', null, '2', 100, '2026-05-01 03:00', '2026-05-29 03:00',
             '2026-06-01 03:00', 'PAID', 'SPREADSHEET', '2026-10-02'),
            (3, 'SYN-A', 7002, '1/1', 100, '2026-10-01 03:00', '2026-10-01 03:00',
             '2026-10-02 03:00', 'PAID', 'SPREADSHEET', '2026-10-02'),
            (4, 'SYN-A', 7001, '1/1', 200, '2026-06-01 03:00', '2026-06-01 03:00',
             null, 'OPEN', 'ERP', '2026-10-02');
        INSERT INTO "Receivable"
            (number, "customerCode", "erpOrderNumber", installment, "amountCents", "issuedAt", "dueAt",
             "paidAt", status, source, "syncedAt")
        VALUES (3, 'SYN-A', 7002, '1/1', 100, '2026-10-01 03:00', '2026-10-01 03:00',
                '2026-10-03 03:00', 'PAID', 'ERP', '2026-10-03')
        ON CONFLICT (number) DO UPDATE SET source = EXCLUDED.source, "paidAt" = EXCLUDED."paidAt";
        CREATE ROLE f26_churn_reader LOGIN PASSWORD 'synthetic-read-only';
        GRANT USAGE ON SCHEMA public TO f26_churn_reader;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO f26_churn_reader;
        COMMIT;
    """)
    assert psql("""SELECT source FROM "Receivable" WHERE number = 3;""") == "ERP"
    return urlunsplit(connection._replace(netloc=f"f26_churn_reader:synthetic-read-only@{host}"))


def run_export(reader, output, coverage_end="2026-09-30"):
    return subprocess.run(
        [
            sys.executable, "-m", "churn_features",
            "--order-coverage-start", "2025-01-01",
            "--order-coverage-end", coverage_end,
            "--payment-coverage-start", "2025-01-01",
            "--payment-coverage-end", "2026-09-30",
            "--validation-month", "2026-05",
            "--output", str(output),
        ],
        cwd=ROOT / "ml",
        env=os.environ | {"DATABASE_URL": reader},
        capture_output=True, text=True,
    )


def test_ac1_to_ac4_export_from_read_only_migrated_postgres(portal_reader, tmp_path):
    output = tmp_path / "first.csv"
    result = run_export(portal_reader, output)
    assert result.returncode == 0, result.stderr
    with output.open(encoding="utf-8", newline="") as csv_file:
        rows = list(csv.DictReader(csv_file))
    may = {
        row["customer_code"]: row for row in rows
        if row["reference_date"] == "2026-05-31"
    }
    assert set(may) == {"SYN-A", "SYN-B"}
    assert may["SYN-A"]["purchase_count_3m"] == "1"
    assert may["SYN-A"]["purchase_value_cents_3m"] == "400"
    assert may["SYN-A"]["payment_delay_mean_days_12m"] == "2.000000"
    assert may["SYN-A"]["churn_target"] == "1"
    assert may["SYN-B"]["churn_target"] == "0"
    assert max(row["reference_date"] for row in rows if row["split"] == "train") == "2025-12-31"

    second = tmp_path / "second.csv"
    result = run_export(portal_reader, second)
    assert result.returncode == 0, result.stderr
    assert output.read_bytes() == second.read_bytes()


def test_ac3_disposable_postgres_cannot_export_unobserved_validation(portal_reader, tmp_path):
    output = tmp_path / "insufficient.csv"
    result = run_export(portal_reader, output, coverage_end="2026-08-28")
    assert result.returncode != 0
    assert "coverage" in result.stderr.lower()
    assert not output.exists()


def test_fixture_query_password_is_absent_from_psql_arguments_and_failure(monkeypatch, capsys):
    import traceback

    marker = "SYNTHETIC-F26-QUERY-PASSWORD"
    monkeypatch.setenv(
        "F26_TEST_DATABASE_URL",
        f"postgresql://fixture@127.0.0.1:5432/f26_churn_test?password={marker}",
    )
    commands = []

    def fail_psql(command, **kwargs):
        commands.extend(command)
        assert kwargs["env"]["PGPASSWORD"] == marker
        raise subprocess.CalledProcessError(2, command, stderr=f"synthetic diagnostic: {marker}")

    monkeypatch.setattr(subprocess, "run", fail_psql)
    with pytest.raises(RuntimeError, match=r"^PostgreSQL fixture command failed\.$") as error:
        portal_reader.__wrapped__()
    diagnostic = "".join(traceback.format_exception(error.value))
    captured = capsys.readouterr()
    exposure = (
        any(marker in argument for argument in commands),
        marker in diagnostic + captured.out + captured.err,
    )
    assert exposure == (False, False)


def test_conflicting_order_items_on_day_90_reject_postgres_export(portal_reader, tmp_path):
    from contextlib import closing

    from psycopg2 import connect

    output = tmp_path / "conflicting-orders.csv"
    with closing(connect(os.environ["F26_TEST_DATABASE_URL"])) as connection:
        with connection, connection.cursor() as cursor:
            cursor.execute("""
                INSERT INTO "Product"
                    (code, description, category, unit, "listPriceCents", active, "erpUpdatedAt", "syncedAt")
                SELECT 'SYN-P-MIXED', description, category, unit, "listPriceCents", active, "erpUpdatedAt", "syncedAt"
                FROM "Product" WHERE code = 'P1';
                INSERT INTO "LegacyOrderLine"
                    ("orderNumber", "rowNumber", "orderedAt", "customerCode", "sellerCode", "productCode",
                     quantity, "unitPriceCents", "totalCents", status, "rowText", "updatedAt")
                SELECT "orderNumber", 79231, "orderedAt", "customerCode", "sellerCode", 'SYN-P-MIXED',
                       quantity, "unitPriceCents", "totalCents", 'INVOICED', '', "updatedAt"
                FROM "LegacyOrderLine" WHERE "orderNumber" = 4;
            """)
        try:
            result = run_export(portal_reader, output)
        finally:
            with connection, connection.cursor() as cursor:
                cursor.execute("""
                    DELETE FROM "LegacyOrderLine" WHERE "productCode" = 'SYN-P-MIXED';
                    DELETE FROM "Product" WHERE code = 'SYN-P-MIXED';
                """)

    assert result.returncode != 0, "A mixed-status order must prevent CSV generation"
    assert "conflict" in result.stderr.lower() and "status" in result.stderr.lower()
    assert "SYN-A" not in result.stderr and "SYN-P-MIXED" not in result.stderr
    assert not output.exists()


def test_erp_purchases_extend_coverage_to_the_last_clean_receivable_sync(portal_reader, tmp_path):
    from contextlib import closing

    from psycopg2 import connect

    output = tmp_path / "extended.csv"
    rejected = tmp_path / "beyond-sync.csv"
    with closing(connect(os.environ["F26_TEST_DATABASE_URL"])) as connection:
        with connection, connection.cursor() as cursor:
            # Clean run started 2026-12-01 21:25 in Recife; a later run rejected records.
            cursor.execute("""
                INSERT INTO "SyncRun"
                    (type, entity, "startedAt", "finishedAt", result, "itemsRead", "itemsRejected")
                VALUES
                    ('ERP_SYNC', 'receivables', '2026-12-02 00:25', '2026-12-02 00:26', 'SUCCESS', 1, 0),
                    ('ERP_SYNC', 'receivables', '2026-12-10 12:00', '2026-12-10 12:01', 'SUCCESS', 1, 1);
            """)
        try:
            accepted = run_export(portal_reader, output, coverage_end="2026-11-30")
            beyond = run_export(portal_reader, rejected, coverage_end="2026-12-01")
        finally:
            with connection, connection.cursor() as cursor:
                cursor.execute("""DELETE FROM "SyncRun" WHERE entity = 'receivables';""")

    assert accepted.returncode == 0, accepted.stderr
    with output.open(encoding="utf-8", newline="") as csv_file:
        rows = list(csv.DictReader(csv_file))
    assert max(row["reference_date"] for row in rows) == "2026-08-31"
    july = {row["customer_code"]: row for row in rows if row["reference_date"] == "2026-07-31"}
    # The ERP order 7002 issued on 2026-10-01 is SYN-A's purchase inside August-October.
    assert july["SYN-A"]["churn_target"] == "0"

    assert beyond.returncode != 0
    assert "coverage" in beyond.stderr.lower()
    assert not rejected.exists()

