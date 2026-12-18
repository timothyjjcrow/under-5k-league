-- No backfill. An absent row uses the site's notification defaults.
BEGIN;

CREATE TABLE "NotificationPreference" (
    "userId" TEXT NOT NULL,
    "enabled" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

COMMIT;
