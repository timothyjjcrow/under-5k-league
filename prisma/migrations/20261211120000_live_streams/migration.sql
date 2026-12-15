-- Live stream alerts: a player's Twitch channel (Connect Twitch on /me) and
-- each broadcast's #live post. Two new tables only; nothing existing
-- changes, so the binary already serving never reads or writes them. No
-- backfill.

BEGIN;

-- CreateTable
CREATE TABLE "StreamChannel" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "twitchUserId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "announce" BOOLEAN NOT NULL DEFAULT true,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "watchedAt" TIMESTAMP(3),

    CONSTRAINT "StreamChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveStream" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "twitchStreamId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "title" TEXT NOT NULL DEFAULT '',
    "gameId" TEXT NOT NULL DEFAULT '',
    "gameName" TEXT NOT NULL DEFAULT '',
    "postClaimedAt" TIMESTAMP(3),
    "messageId" TEXT,
    "webhookId" TEXT,
    "postStartedAt" TIMESTAMP(3),
    "pinged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveStream_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StreamChannel_userId_key" ON "StreamChannel"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StreamChannel_twitchUserId_key" ON "StreamChannel"("twitchUserId");

-- CreateIndex
CREATE UNIQUE INDEX "LiveStream_twitchStreamId_key" ON "LiveStream"("twitchStreamId");

-- CreateIndex
CREATE INDEX "LiveStream_channelId_startedAt_idx" ON "LiveStream"("channelId", "startedAt");

-- CreateIndex
CREATE INDEX "LiveStream_endedAt_idx" ON "LiveStream"("endedAt");

-- AddForeignKey
ALTER TABLE "StreamChannel" ADD CONSTRAINT "StreamChannel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveStream" ADD CONSTRAINT "LiveStream_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "StreamChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
