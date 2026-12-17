-- A Discord announcement preference does not grant permission to list a
-- player's personal Dota 2 streams on league TV or Home.
BEGIN;

ALTER TABLE "StreamChannel" ADD COLUMN "shareDota" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
