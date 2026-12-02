import { getTeamLogo } from "@/lib/team-logo-service";
import {
  TEAM_LOGO_HEADERS,
  TEAM_LOGO_MISSING_HEADERS,
  parseTeamLogoFileName,
} from "@/lib/team-logo-upload";

// A logo uploaded through the team form (team-logo-upload.ts), at
// /team-logos/<sha-256>.<png|webp>. Outside /api on purpose: normalizeTeamLogoUrl
// refuses the app's endpoints as logos, and this is a plain image file. The
// address is the picture's hash, so the answer is kept for good and the
// Cloudflare edge serves repeat requests without asking the box.
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const wanted = parseTeamLogoFileName(file);
  if (!wanted) {
    return new Response("Not found", { status: 404, headers: TEAM_LOGO_MISSING_HEADERS });
  }
  let logo: Awaited<ReturnType<typeof getTeamLogo>>;
  try {
    logo = await getTeamLogo(wanted.id);
  } catch {
    return new Response("The logo is unavailable. Try again shortly.", {
      status: 503,
      headers: TEAM_LOGO_MISSING_HEADERS,
    });
  }
  // The extension must match what was stored, so one picture has one address.
  if (!logo || logo.contentType !== wanted.contentType) {
    return new Response("Not found", { status: 404, headers: TEAM_LOGO_MISSING_HEADERS });
  }
  return new Response(logo.bytes, {
    headers: {
      ...TEAM_LOGO_HEADERS,
      "content-type": logo.contentType,
      "content-length": String(logo.bytes.byteLength),
    },
  });
}
