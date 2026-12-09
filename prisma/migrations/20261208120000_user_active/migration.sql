-- Task #28 (2026-12-08): deactivate an account instead of deleting it.
-- Every existing account stays active.
ALTER TABLE "User" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
