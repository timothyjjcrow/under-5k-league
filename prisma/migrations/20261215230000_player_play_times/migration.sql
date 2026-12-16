-- Private recurring availability and dated overrides, one document per account.
BEGIN;

CREATE TABLE "PlayerPlayTimes" (
    "userId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerPlayTimes_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "PlayerPlayTimes" ADD CONSTRAINT "PlayerPlayTimes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
