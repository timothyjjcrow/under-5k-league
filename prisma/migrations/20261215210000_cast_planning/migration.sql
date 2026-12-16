-- Scheduled broadcast plans and optional Discord reminders. Additive only.
BEGIN;

-- CreateTable
CREATE TABLE "CastPlan" (
    "matchId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CastPlan_pkey" PRIMARY KEY ("matchId","channelId")
);

-- CreateTable
CREATE TABLE "CastInterest" (
    "matchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reminderDiscordId" TEXT,
    "attemptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CastInterest_pkey" PRIMARY KEY ("matchId","userId")
);

-- CreateIndex
CREATE INDEX "CastPlan_channelId_idx" ON "CastPlan"("channelId");

-- CreateIndex
CREATE INDEX "CastInterest_userId_idx" ON "CastInterest"("userId");

-- CreateIndex
CREATE INDEX "CastInterest_attemptedAt_matchId_idx" ON "CastInterest"("attemptedAt", "matchId");

-- AddForeignKey
ALTER TABLE "CastPlan" ADD CONSTRAINT "CastPlan_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CastPlan" ADD CONSTRAINT "CastPlan_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "StreamChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CastInterest" ADD CONSTRAINT "CastInterest_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CastInterest" ADD CONSTRAINT "CastInterest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
