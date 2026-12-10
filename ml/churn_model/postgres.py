"""Read the active customers and append `ChurnRisk` rows (ADR 0012) with the scoring role."""

from contextlib import closing
from datetime import datetime

from psycopg2 import connect
from psycopg2.errors import UniqueViolation
from psycopg2.extras import RealDictCursor

from churn_features.postgres import libpq_dsn


def read_customers(database_url: str) -> list[dict]:
    with closing(connect(libpq_dsn(database_url))) as connection:
        connection.set_session(readonly=True)
        with connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute("""SELECT code, status::text AS status FROM public."Customer" """)
            return cursor.fetchall()


def append_risks(database_url: str, calculated_at: datetime, version: str, rows: list[dict]) -> int:
    """Insert in one transaction; rows already written for the same week are left untouched.
    Returns the number of rows written.

    `ON CONFLICT` would need SELECT on "ChurnRisk", which the scoring role does not have, so each
    row has its own savepoint and a repeated (customer, week) is skipped.
    """
    written = 0
    with closing(connect(libpq_dsn(database_url))) as connection:
        with connection, connection.cursor() as cursor:
            for row in rows:
                cursor.execute("SAVEPOINT churn_risk")
                try:
                    cursor.execute("""
                        INSERT INTO public."ChurnRisk"
                            ("customerCode", "calculatedAt", probability, band, "mainReason", "modelVersion")
                        VALUES (%s, %s, %s, %s::"ChurnBand", %s, %s)
                    """, (row["customer_code"], calculated_at, row["probability"], row["band"],
                          row["main_reason"], version))
                except UniqueViolation:
                    cursor.execute("ROLLBACK TO SAVEPOINT churn_risk")
                    continue
                cursor.execute("RELEASE SAVEPOINT churn_risk")
                written += 1
    return written
