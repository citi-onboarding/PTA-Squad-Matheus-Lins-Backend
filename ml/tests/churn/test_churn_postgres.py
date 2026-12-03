"""F26 / US-026: exercise the export against the migrated portal schema."""

import csv
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit

import pytest

ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture(scope="module")
def portal_reader():
    url = os.environ.get("F26_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set F26_TEST_DATABASE_URL to an empty disposable PostgreSQL database")
    parts = urlsplit(url)
    assert parts.path == "/f26_churn_test", "Use the dedicated disposable database"

    def psql(statement):
        host = parts.netloc.rsplit("@", 1)[-1]
        username = parts.netloc.split("@", 1)[0].split(":", 1)[0] if "@" in parts.netloc else ""
        connection = parts._replace(netloc=f"{username}@{host}" if username else host)
        env = os.environ.copy()
        if parts.password is not None:
            env["PGPASSWORD"] = unquote(parts.password)
        return subprocess.run(
            ["psql", urlunsplit(connection), "-XqAt", "-v", "ON_ERROR_STOP=1"],
            input=statement, text=True, capture_output=True, check=True, env=env,
        ).stdout.strip()

    assert psql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public';") == "0"
    subprocess.run(
        [str(ROOT / "node_modules/.bin/prisma"), "migrate", "deploy"],
        cwd=ROOT, env=os.environ | {"DATABASE_URL": url}, check=True,
    )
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
            (3, 'SYN-A', 7002, '1', 100, '2026-10-01 03:00', '2026-10-01 03:00',
             '2026-10-02 03:00', 'PAID', 'SPREADSHEET', '2026-10-02'),
            (4, 'SYN-A', 7001, '1', 200, '2026-06-01 03:00', '2026-06-01 03:00',
             null, 'OPEN', 'ERP', '2026-10-02');
        INSERT INTO "Receivable"
            (number, "customerCode", "erpOrderNumber", installment, "amountCents", "issuedAt", "dueAt",
             "paidAt", status, source, "syncedAt")
        VALUES (3, 'SYN-A', 7002, '1', 100, '2026-10-01 03:00', '2026-10-01 03:00',
                '2026-10-03 03:00', 'PAID', 'ERP', '2026-10-03')
        ON CONFLICT (number) DO UPDATE SET source = EXCLUDED.source, "paidAt" = EXCLUDED."paidAt";
        CREATE ROLE f26_churn_reader LOGIN PASSWORD 'synthetic-read-only';
        GRANT USAGE ON SCHEMA public TO f26_churn_reader;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO f26_churn_reader;
        COMMIT;
    """)
    assert psql("""SELECT source FROM "Receivable" WHERE number = 3;""") == "ERP"
    reader_host = parts.netloc.rsplit("@", 1)[-1]
    return urlunsplit(parts._replace(netloc=f"f26_churn_reader:synthetic-read-only@{reader_host}"))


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
