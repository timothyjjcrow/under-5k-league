-- One new, empty table. No backfill here: the hourly pass fills in each
-- recorded game's story from OpenDota, a few at a time.
BEGIN;

CREATE TABLE "GameStory" (
    "dotaMatchId" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "parsed" BOOLEAN NOT NULL DEFAULT false,
    "checks" INTEGER NOT NULL DEFAULT 1,
    "nextCheckAt" TIMESTAMP(3),
    CONSTRAINT "GameStory_pkey" PRIMARY KEY ("dotaMatchId")
);
CREATE INDEX "GameStory_nextCheckAt_idx" ON "GameStory"("nextCheckAt");

COMMIT;
