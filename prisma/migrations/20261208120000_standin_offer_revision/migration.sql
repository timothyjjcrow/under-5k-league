-- Earlier offers only prove availability for the original kickoff. After a
-- retime, a volunteer can confirm the current night on the same offer row.
BEGIN;
ALTER TABLE "StandinOffer" ADD COLUMN "scheduleRevision" INTEGER NOT NULL DEFAULT 0;
COMMIT;
