-- Two new, empty tables. No backfill: a phone signs up from the Alerts page,
-- and page counts start with the release.
BEGIN;

CREATE TABLE "PhoneAlert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "matchFound" BOOLEAN NOT NULL DEFAULT true,
    "matches" BOOLEAN NOT NULL DEFAULT true,
    "following" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PhoneAlert_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PhoneAlert_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PhoneAlert_endpoint_key" ON "PhoneAlert"("endpoint");
CREATE INDEX "PhoneAlert_userId_idx" ON "PhoneAlert"("userId");

CREATE TABLE "PageCount" (
    "day" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "phoneViews" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PageCount_pkey" PRIMARY KEY ("day", "page")
);

COMMIT;
