-- The perspective belongs to the current series selection. Older clients
-- may omit it, including when already live at the time of this upgrade.
BEGIN;

ALTER TABLE "StreamChannel" ADD COLUMN "matchKind" TEXT;

COMMIT;
