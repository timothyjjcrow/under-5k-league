-- Existing seats and seats created by the previous release stay opted out.
BEGIN;

ALTER TABLE "TeamMember" ADD COLUMN "playoffStandin" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
