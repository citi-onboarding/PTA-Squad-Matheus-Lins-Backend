"""F26 / US-026 (#25): weekly scoring against the migrated portal schema, with the scoring role.

Creates its own disposable database next to F26_TEST_DATABASE_URL, so it never shares state
with the #13 export tests. Synthetic data only.
"""

import json
import os
import shutil
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import pytest

ROOT = Path(__file__).resolve().parents[3]
DATABASE = "f26_churn_model_test"
ROLE_PASSWORD = "synthetic-scoring-role"

MODEL = {
    "version": "churn-logreg-synthetic",
    "intercept": -1.0,
    "features": [
        {"name": "recency_days", "transform": "identity", "median": 10.0,
         "mean": 30.0, "scale": 10.0, "coefficient": 1.0},
    ],
    "cutoffs": {"high": 0.6, "medium": 0.3},
    "order_coverage_start": "2025-01-01",
    "payment_coverage_start": "2025-01-01",
}


def connect(url):
    from psycopg2 import connect as pg_connect

    return pg_connect(url)


@pytest.fixture(scope="module")
def scoring_database():
    base = os.environ.get("F26_TEST_DATABASE_URL")
    if not base:
        pytest.skip("Set F26_TEST_DATABASE_URL to a disposable PostgreSQL server")
    parts = urlsplit(base)
    assert parts.path == "/f26_churn_test", "Use the dedicated disposable database"
    owner_url = urlunsplit(parts._replace(path=f"/{DATABASE}"))

    with closing(connect(base)) as admin:
        admin.autocommit = True
        with admin.cursor() as cursor:
            cursor.execute(f"DROP DATABASE IF EXISTS {DATABASE}")
            cursor.execute(f"CREATE DATABASE {DATABASE}")

    prisma = shutil.which("prisma", path=str(ROOT / "node_modules" / ".bin"))
    try:
        subprocess.run([prisma, "migrate", "deploy"], cwd=ROOT, capture_output=True, check=True,
                       env=os.environ | {"DATABASE_URL": owner_url})
    except (subprocess.CalledProcessError, OSError, TypeError):
        raise RuntimeError("PostgreSQL fixture migration failed.") from None

    role_script = (ROOT / "ml" / "sql" / "churn_scoring_role.sql").read_text(encoding="utf-8")
    with closing(connect(owner_url)) as connection:
        with connection, connection.cursor() as cursor:
            cursor.execute("""
                INSERT INTO "Customer"
                    (code, "legalName", cnpj, city, state, segment, "creditLimitCents",
                     "sellerCode", "registeredAt", status, "erpUpdatedAt", "syncedAt")
                SELECT code, 'Synthetic ' || code, 'test', 'test', 'PE', 'segment', 0,
                       'TEST', '2025-01-01', status::"CustomerStatus", '2026-12-01', '2026-12-01'
                FROM (VALUES ('SYN-OLD', 'ACTIVE'), ('SYN-LOYAL', 'ACTIVE'), ('SYN-NEW', 'ACTIVE'),
                             ('SYN-NEVER', 'ACTIVE'), ('SYN-BLOCKED', 'BLOCKED'),
                             ('SYN-GONE', 'INACTIVE')) AS customer(code, status);
                INSERT INTO "Product"
                    (code, description, category, unit, "listPriceCents", active, "erpUpdatedAt", "syncedAt")
                VALUES ('P1', 'Synthetic', 'test', 'un', 100, true, '2026-12-01', '2026-12-01');
                INSERT INTO "LegacyOrderLine"
                    ("orderNumber", "rowNumber", "orderedAt", "customerCode", "sellerCode", "productCode",
                     quantity, "unitPriceCents", "totalCents", status, "rowText", "updatedAt")
                VALUES
                    (1, 1, '2026-03-02 15:00', 'SYN-OLD', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-12-01'),
                    (2, 2, '2026-03-02 15:00', 'SYN-LOYAL', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-12-01'),
                    (3, 3, '2026-03-02 15:00', 'SYN-BLOCKED', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-12-01'),
                    (4, 4, '2026-03-02 15:00', 'SYN-GONE', 'TEST', 'P1', 1, 100, 100, 'INVOICED', '', '2026-12-01');
                INSERT INTO "Receivable"
                    (number, "customerCode", "erpOrderNumber", installment, "amountCents", "issuedAt",
                     "dueAt", "paidAt", status, source, "syncedAt")
                VALUES
                    (10, 'SYN-LOYAL', 9001, '1/1', 100, '2026-12-01 15:00', '2026-12-31 15:00',
                     null, 'OPEN', 'ERP', '2026-12-08'),
                    (11, 'SYN-NEW', 9002, '1/1', 100, '2026-11-10 15:00', '2026-12-10 15:00',
                     null, 'OPEN', 'ERP', '2026-12-08');
                -- Clean receivable sync started on Monday 2026-12-07 in Recife.
                INSERT INTO "SyncRun"
                    (type, entity, "startedAt", "finishedAt", result, "itemsRead", "itemsRejected")
                VALUES ('ERP_SYNC', 'receivables', '2026-12-07 12:00', '2026-12-07 12:01', 'SUCCESS', 2, 0);
            """)
            cursor.execute(role_script)
            # The script is idempotent: a second run changes nothing and does not fail.
            cursor.execute(role_script)
            cursor.execute(f"ALTER ROLE churn_scoring LOGIN PASSWORD '{ROLE_PASSWORD}'")

    host = parts.netloc.rsplit("@", 1)[-1]
    role_url = urlunsplit(parts._replace(netloc=f"churn_scoring:{ROLE_PASSWORD}@{host}", path=f"/{DATABASE}"))
    yield owner_url, role_url

    # The role is cluster-wide: leave it without login and drop the disposable database.
    with closing(connect(base)) as admin:
        admin.autocommit = True
        with admin.cursor() as cursor:
            cursor.execute("ALTER ROLE churn_scoring NOLOGIN")
            cursor.execute(f"DROP DATABASE IF EXISTS {DATABASE}")


@pytest.fixture
def model_file(tmp_path):
    path = tmp_path / "model.json"
    path.write_text(json.dumps(MODEL), encoding="utf-8")
    return path


def score(role_url, model_file, reference):
    return subprocess.run(
        [sys.executable, "-m", "churn_model", "score", "--reference-date", reference,
         "--model", str(model_file)],
        cwd=ROOT / "ml", env=os.environ | {"DATABASE_URL": role_url},
        capture_output=True, text=True,
    )


def risks(owner_url):
    with closing(connect(owner_url)) as connection, connection.cursor() as cursor:
        cursor.execute("""
            SELECT "customerCode", to_char("calculatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI'),
                   probability, band::text, "mainReason", "modelVersion", id
            FROM "ChurnRisk" ORDER BY "calculatedAt", "customerCode"
        """)
        return cursor.fetchall()


def test_weekly_scoring_with_the_scoring_role(scoring_database, model_file):
    owner_url, role_url = scoring_database

    first = score(role_url, model_file, "2026-12-06")
    assert first.returncode == 0, first.stderr
    rows = risks(owner_url)
    assert [(row[0], row[1]) for row in rows] == [
        ("SYN-LOYAL", "2026-12-07T03:00"), ("SYN-OLD", "2026-12-07T03:00")]
    for _, _, probability, band, reason, version, _ in rows:
        assert 0 <= probability <= 1
        assert band in {"HIGH", "MEDIUM", "LOW"}
        assert reason.strip()
        assert version == "churn-logreg-synthetic"
    # SYN-OLD last bought 279 days before the reference; SYN-LOYAL 5 days before.
    assert {row[0]: row[3] for row in rows} == {"SYN-OLD": "HIGH", "SYN-LOYAL": "LOW"}
    log = first.stdout + first.stderr
    assert "SYN-NEW" in log and "SYN-NEVER" in log and "insufficient history" in log
    assert ROLE_PASSWORD not in log

    again = score(role_url, model_file, "2026-12-06")
    assert again.returncode == 0, again.stderr
    assert risks(owner_url) == rows


def test_a_new_week_appends_and_an_unsynchronized_week_is_refused(scoring_database, model_file):
    owner_url, role_url = scoring_database
    before = risks(owner_url)

    refused = score(role_url, model_file, "2026-12-13")
    assert refused.returncode != 0
    assert "coverage" in refused.stderr.lower()
    assert risks(owner_url) == before

    with closing(connect(owner_url)) as connection:
        with connection, connection.cursor() as cursor:
            cursor.execute("""
                INSERT INTO "SyncRun"
                    (type, entity, "startedAt", "finishedAt", result, "itemsRead", "itemsRejected")
                VALUES ('ERP_SYNC', 'receivables', '2026-12-14 12:00', '2026-12-14 12:01', 'SUCCESS', 2, 0)
            """)
    added = score(role_url, model_file, "2026-12-13")
    assert added.returncode == 0, added.stderr
    after = risks(owner_url)
    assert after[:len(before)] == before
    assert {row[1] for row in after[len(before):]} == {"2026-12-14T03:00"}


def test_the_fixture_refuses_a_database_other_than_the_disposable_one(monkeypatch):
    monkeypatch.setenv("F26_TEST_DATABASE_URL", "postgresql://owner@staging.example:5432/distrilux")
    reached = []
    monkeypatch.setattr(sys.modules[__name__], "connect", lambda url: reached.append(url))
    with pytest.raises(AssertionError, match="disposable"):
        next(scoring_database.__wrapped__())
    assert reached == []


def test_the_scoring_role_cannot_change_other_data(scoring_database):
    from psycopg2 import errors

    _, role_url = scoring_database
    statements = [
        """UPDATE "ChurnRisk" SET band = 'LOW'""",
        """DELETE FROM "ChurnRisk\"""",
        """UPDATE "Customer" SET status = 'INACTIVE'""",
        """INSERT INTO "SyncRun" (type, entity, "startedAt", result, "itemsRead", "itemsRejected")
           VALUES ('ERP_SYNC', 'receivables', now(), 'SUCCESS', 0, 0)""",
    ]
    for statement in statements:
        with closing(connect(role_url)) as connection, connection.cursor() as cursor:
            with pytest.raises(errors.InsufficientPrivilege):
                cursor.execute(statement)
