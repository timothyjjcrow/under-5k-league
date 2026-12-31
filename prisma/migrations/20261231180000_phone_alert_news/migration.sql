-- When a kickoff was last moved, and the "your result is in" choice on a phone.
-- Additive: the serving release ignores both, and no row needs a backfill.
BEGIN;
ALTER TABLE "Match" ADD COLUMN "kickoffChangedAt" TIMESTAMP(3);
ALTER TABLE "PhoneAlert" ADD COLUMN "results" BOOLEAN NOT NULL DEFAULT false;
COMMIT;
