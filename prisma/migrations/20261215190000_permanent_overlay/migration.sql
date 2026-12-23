-- Existing channels begin with a unique signed link and no delay.
BEGIN;

ALTER TABLE "StreamChannel"
  ADD COLUMN "overlayRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "overlayDelaySeconds" INTEGER NOT NULL DEFAULT 0;

COMMIT;
