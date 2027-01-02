-- Moderators (a nullable stamp on the player), who did an admin action as
-- what, and league bans. Additive: the serving release ignores all three.
BEGIN;

ALTER TABLE "User" ADD COLUMN "moderatorAt" TIMESTAMP(3);
ALTER TABLE "AdminAction" ADD COLUMN "actorRole" TEXT;

CREATE TABLE "LeagueBan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3),
    "seasonId" TEXT,
    "bannedById" TEXT NOT NULL,
    "bannedByName" TEXT NOT NULL,
    "liftedAt" TIMESTAMP(3),
    "liftedByName" TEXT,
    CONSTRAINT "LeagueBan_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LeagueBan_userId_liftedAt_idx" ON "LeagueBan"("userId", "liftedAt");
ALTER TABLE "LeagueBan" ADD CONSTRAINT "LeagueBan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeagueBan" ADD CONSTRAINT "LeagueBan_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
