"""Read the portal's cleaned data in one read-only PostgreSQL snapshot."""

from contextlib import closing
from urllib.parse import parse_qsl, urlencode, urlsplit

from psycopg2 import connect
from psycopg2.extras import RealDictCursor


def libpq_dsn(database_url: str) -> str:
    """Prisma URLs may include a schema argument that libpq does not accept."""
    url = urlsplit(database_url)
    if url.scheme not in {"postgres", "postgresql"}:
        raise ValueError("Use a PostgreSQL URI in DATABASE_URL.")
    options = parse_qsl(url.query, keep_blank_values=True)
    if any(value != "public" for name, value in options if name == "schema"):
        raise ValueError("The portal snapshot must use the public schema.")
    return url._replace(query=urlencode([(key, value) for key, value in options if key != "schema"])).geturl()


def read_snapshot(database_url: str):
    with closing(connect(libpq_dsn(database_url))) as connection:
        connection.set_session(isolation_level="REPEATABLE READ", readonly=True)
        with connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute("""
                SELECT "customerCode" AS customer_code,
                       ("orderedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Recife')::date AS date,
                       "orderNumber" AS order_number, "totalCents" AS total_cents, status
                FROM public."LegacyOrderLine"
            """)
            orders = cursor.fetchall()
            cursor.execute("""
                SELECT number, "customerCode" AS customer_code,
                       ("issuedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Recife')::date AS issued_at,
                       ("dueAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Recife')::date AS due_at,
                       ("paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Recife')::date AS paid_at,
                       source, "erpOrderNumber" AS erp_order_number, installment,
                       "amountCents" AS amount_cents
                FROM public."Receivable"
            """)
            titles = cursor.fetchall()
            # A run that rejected records did not store every receivable it read.
            cursor.execute("""
                SELECT max(("startedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Recife')::date) AS started
                FROM public."SyncRun"
                WHERE type = 'ERP_SYNC' AND entity = 'receivables'
                  AND result = 'SUCCESS' AND "itemsRejected" = 0
            """)
            return orders, titles, cursor.fetchone()["started"]
