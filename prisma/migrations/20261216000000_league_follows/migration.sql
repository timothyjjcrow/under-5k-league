-- Private follows and per-subscriber delivery claims.
BEGIN;

CREATE TABLE "FollowRule" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "categories" TEXT NOT NULL,
    "discordId" TEXT,
    "hideScores" BOOLEAN NOT NULL DEFAULT true,
    "revision" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FollowRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FollowReceipt" (
    "userId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "attemptedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowReceipt_pkey" PRIMARY KEY ("userId","eventKey")
);

CREATE UNIQUE INDEX "FollowRule_userId_kind_subjectId_key" ON "FollowRule"("userId", "kind", "subjectId");
CREATE INDEX "FollowRule_kind_subjectId_idx" ON "FollowRule"("kind", "subjectId");
CREATE INDEX "FollowRule_discordId_idx" ON "FollowRule"("discordId");
CREATE INDEX "FollowReceipt_createdAt_idx" ON "FollowReceipt"("createdAt");

ALTER TABLE "FollowRule" ADD CONSTRAINT "FollowRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowReceipt" ADD CONSTRAINT "FollowReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
