-- Team logos uploaded through the site: a captain picks an image on the team
-- form instead of hosting it on Imgur, which Britain can't reach. One new
-- table only; nothing existing changes, so the binary already serving never
-- reads or writes it. No backfill.

BEGIN;

-- CreateTable
CREATE TABLE "TeamLogo" (
    "id" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamLogo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamLogo_uploadedById_createdAt_idx" ON "TeamLogo"("uploadedById", "createdAt");

COMMIT;
