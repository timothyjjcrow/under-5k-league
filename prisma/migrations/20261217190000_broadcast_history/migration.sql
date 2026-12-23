BEGIN;
-- AlterTable
ALTER TABLE "StreamChannel" ADD COLUMN     "archiveVods" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "availableUntil" TIMESTAMP(3),
ADD COLUMN     "casterNote" TEXT,
ADD COLUMN     "favoriteTeamId" TEXT;

-- AlterTable
ALTER TABLE "Highlight" ADD COLUMN     "broadcasterId" TEXT;

-- AlterTable
ALTER TABLE "CastPlan" ADD COLUMN     "backup" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openingAttemptedAt" TIMESTAMP(3),
ADD COLUMN     "openingDiscordId" TEXT;

-- AlterTable
ALTER TABLE "CastInterest" ADD COLUMN     "liveAttemptedAt" TIMESTAMP(3),
ADD COLUMN     "liveDiscordId" TEXT;

-- CreateTable
CREATE TABLE "Broadcast" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "twitchStreamId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "airedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "videoId" TEXT,
    "durationSecs" INTEGER,
    "chapters" TEXT,
    "checkedAt" TIMESTAMP(3),

    CONSTRAINT "Broadcast_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CasterStar" (
    "channelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "CasterStar_pkey" PRIMARY KEY ("channelId","userId")
);

-- CreateIndex
CREATE INDEX "Broadcast_matchId_airedAt_idx" ON "Broadcast"("matchId", "airedAt");

-- CreateIndex
CREATE INDEX "Broadcast_channelId_airedAt_idx" ON "Broadcast"("channelId", "airedAt");

-- CreateIndex
CREATE INDEX "Broadcast_airedAt_id_idx" ON "Broadcast"("airedAt", "id");

-- CreateIndex
CREATE INDEX "Broadcast_checkedAt_airedAt_idx" ON "Broadcast"("checkedAt", "airedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Broadcast_channelId_matchId_twitchStreamId_key" ON "Broadcast"("channelId", "matchId", "twitchStreamId");

-- CreateIndex
CREATE INDEX "CasterStar_userId_idx" ON "CasterStar"("userId");

-- CreateIndex
CREATE INDEX "StreamChannel_availableUntil_idx" ON "StreamChannel"("availableUntil");

-- CreateIndex
CREATE INDEX "Highlight_broadcasterId_status_idx" ON "Highlight"("broadcasterId", "status");

-- CreateIndex
CREATE INDEX "CastPlan_openingAttemptedAt_matchId_idx" ON "CastPlan"("openingAttemptedAt", "matchId");

-- CreateIndex
CREATE INDEX "CastInterest_liveAttemptedAt_matchId_idx" ON "CastInterest"("liveAttemptedAt", "matchId");

-- AddForeignKey
ALTER TABLE "Broadcast" ADD CONSTRAINT "Broadcast_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "StreamChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Broadcast" ADD CONSTRAINT "Broadcast_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CasterStar" ADD CONSTRAINT "CasterStar_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "StreamChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CasterStar" ADD CONSTRAINT "CasterStar_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
