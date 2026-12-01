import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { canEditTeamIdentity } from "./team-identity";
import {
  TEAM_LOGO_DAILY_LIMIT_ERROR,
  TEAM_LOGO_DAILY_UPLOADS,
  inspectTeamLogoBytes,
  teamLogoPath,
  type TeamLogoContentType,
} from "./team-logo-upload";

/**
 * Store an uploaded team logo and give back the address to save on the team
 * (team-logo-upload.ts says why). Storing changes no team: the captain still
 * presses Save team, which runs every saveTeamIdentity guard on the new
 * address. So this only decides who may add a picture to the store.
 */

export type StoreTeamLogoResult =
  | { ok: true; logoUrl: string }
  | { ok: false; error: string };

const NOT_ALLOWED =
  "Only this team's captain or an admin can upload its logo. If the captaincy just changed, reload the page.";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function storeTeamLogo(input: {
  uploader: { userId: string; isAdmin: boolean };
  teamId: string;
  bytes: Uint8Array;
  now?: Date;
}): Promise<StoreTeamLogoResult> {
  // The same rule that shows the form. A captaincy that moves right after
  // this read only lets the old captain add a picture to the store; the
  // save that would put it on the team re-checks the captaincy in its WHERE.
  const team = await prisma.team.findUnique({
    where: { id: input.teamId },
    select: {
      captainId: true,
      season: { select: { isActive: true, status: true } },
    },
  });
  if (
    !team ||
    !canEditTeamIdentity({
      viewer: {
        id: input.uploader.userId,
        role: input.uploader.isAdmin ? "ADMIN" : "USER",
      },
      captainId: team.captainId,
      seasonIsActive: team.season.isActive,
      seasonStatus: team.season.status,
    })
  ) {
    return { ok: false, error: NOT_ALLOWED };
  }

  const image = inspectTeamLogoBytes(input.bytes);
  if ("error" in image) return { ok: false, error: image.error };
  const id = createHash("sha256").update(input.bytes).digest("hex");
  const logoUrl = teamLogoPath(id, image.contentType);

  // The same picture again (a second try, or another team's) is the row
  // that is already there, and costs nobody their daily allowance.
  const existing = await prisma.teamLogo.findUnique({
    where: { id },
    select: { id: true },
  });
  if (existing) return { ok: true, logoUrl };

  // A soft limit that keeps one person from filling the store: two uploads
  // at the same instant may both pass the count. Nothing depends on the
  // exact number, so it is a count, not a guarded claim.
  if (!input.uploader.isAdmin) {
    const since = new Date((input.now ?? new Date()).getTime() - DAY_MS);
    const recent = await prisma.teamLogo.count({
      where: { uploadedById: input.uploader.userId, createdAt: { gte: since } },
    });
    if (recent >= TEAM_LOGO_DAILY_UPLOADS) {
      return { ok: false, error: TEAM_LOGO_DAILY_LIMIT_ERROR };
    }
  }

  try {
    await prisma.teamLogo.create({
      data: {
        id,
        contentType: image.contentType,
        bytes: Buffer.from(input.bytes),
        width: image.width,
        height: image.height,
        uploadedById: input.uploader.userId,
      },
    });
  } catch (error) {
    // The same picture stored by a rival upload in between: the bytes are
    // identical by definition, so the row it wrote is this one.
    if (!isUniqueViolation(error)) throw error;
  }
  return { ok: true, logoUrl };
}

/** An uploaded logo's bytes and type, for /team-logos/<file>. */
export async function getTeamLogo(
  id: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: TeamLogoContentType } | null> {
  const row = await prisma.teamLogo.findUnique({
    where: { id },
    select: { bytes: true, contentType: true },
  });
  if (!row) return null;
  if (row.contentType !== "image/png" && row.contentType !== "image/webp") {
    return null;
  }
  return { bytes: new Uint8Array(row.bytes), contentType: row.contentType };
}
