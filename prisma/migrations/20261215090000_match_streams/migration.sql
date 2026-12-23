-- Additive to the channel and broadcast tables. No existing user opts into
-- series promotion, and an older app can continue writing both tables.
BEGIN;

ALTER TABLE "StreamChannel"
  ADD COLUMN "matchId" TEXT,
  ADD COLUMN "matchSelectedAt" TIMESTAMP(3);

CREATE INDEX "StreamChannel_matchId_idx" ON "StreamChannel"("matchId");
ALTER TABLE "StreamChannel" ADD CONSTRAINT "StreamChannel_matchId_fkey"
  FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LiveStream"
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "postDigest" TEXT;

COMMIT;
