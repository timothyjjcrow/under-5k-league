-- Private strategy sections, versioned independently per team and fixture.
BEGIN;

CREATE TABLE "TeamRoomSection" (
    "teamId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "editorId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamRoomSection_pkey" PRIMARY KEY ("teamId","scope","section")
);

CREATE INDEX "TeamRoomSection_editorId_idx" ON "TeamRoomSection"("editorId");

ALTER TABLE "TeamRoomSection" ADD CONSTRAINT "TeamRoomSection_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeamRoomSection" ADD CONSTRAINT "TeamRoomSection_editorId_fkey" FOREIGN KEY ("editorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
