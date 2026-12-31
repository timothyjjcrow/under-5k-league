-- One new, empty table: a playoff five or a called bracket per person.
BEGIN;

CREATE TABLE "PlayoffEntry" (
    "id" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "picks" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PlayoffEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlayoffEntry_seasonId_userId_game_key" ON "PlayoffEntry"("seasonId", "userId", "game");
CREATE INDEX "PlayoffEntry_userId_idx" ON "PlayoffEntry"("userId");
ALTER TABLE "PlayoffEntry" ADD CONSTRAINT "PlayoffEntry_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlayoffEntry" ADD CONSTRAINT "PlayoffEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
