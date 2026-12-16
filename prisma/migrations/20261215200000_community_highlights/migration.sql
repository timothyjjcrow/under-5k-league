-- Community highlights. Additive tables only, no existing rows to backfill.
BEGIN;

-- CreateTable
CREATE TABLE "Highlight" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "clipId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "broadcaster" TEXT NOT NULL,
    "creator" TEXT NOT NULL,
    "duration" DOUBLE PRECISION NOT NULL,
    "submittedById" TEXT NOT NULL,
    "playerId" TEXT,
    "gameNumber" INTEGER NOT NULL,
    "clockSeconds" INTEGER,
    "momentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Highlight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HighlightVote" (
    "highlightId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HighlightVote_pkey" PRIMARY KEY ("highlightId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Highlight_clipId_key" ON "Highlight"("clipId");

-- CreateIndex
CREATE INDEX "Highlight_matchId_status_idx" ON "Highlight"("matchId", "status");

-- CreateIndex
CREATE INDEX "Highlight_playerId_status_idx" ON "Highlight"("playerId", "status");

-- CreateIndex
CREATE INDEX "Highlight_status_createdAt_idx" ON "Highlight"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Highlight_submittedById_status_idx" ON "Highlight"("submittedById", "status");

-- CreateIndex
CREATE INDEX "Highlight_momentId_idx" ON "Highlight"("momentId");

-- CreateIndex
CREATE INDEX "HighlightVote_userId_idx" ON "HighlightVote"("userId");

-- AddForeignKey
ALTER TABLE "Highlight" ADD CONSTRAINT "Highlight_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Highlight" ADD CONSTRAINT "Highlight_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Highlight" ADD CONSTRAINT "Highlight_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HighlightVote" ADD CONSTRAINT "HighlightVote_highlightId_fkey" FOREIGN KEY ("highlightId") REFERENCES "Highlight"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HighlightVote" ADD CONSTRAINT "HighlightVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
