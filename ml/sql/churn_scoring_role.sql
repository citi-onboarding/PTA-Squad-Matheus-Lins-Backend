-- F26 / US-026 (#25), ADR 0018: the role of the weekly churn scoring.
-- It reads the four tables the scoring uses and only appends to "ChurnRisk" (ADR 0012).
-- Run it as the database owner after the migrations; it is safe to run again.
-- Then set the password outside this file and build CHURN_DATABASE_URL with it:
--   ALTER ROLE churn_scoring LOGIN PASSWORD '<secret>';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'churn_scoring') THEN
    CREATE ROLE churn_scoring NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO churn_scoring;
GRANT SELECT ON public."Customer", public."LegacyOrderLine", public."Receivable", public."SyncRun"
  TO churn_scoring;
GRANT INSERT ON public."ChurnRisk" TO churn_scoring;
GRANT USAGE ON SEQUENCE public."ChurnRisk_id_seq" TO churn_scoring;
