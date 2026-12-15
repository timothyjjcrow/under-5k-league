import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { requireJsonContentType, readBoundedJsonObject } from "@/lib/json-mutation";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { resolveSiteUrl } from "@/lib/site-url";
import { validWeeklyNewsSignature } from "@/lib/weekly-news-auth";
import { deliverWeeklyNewsLink, pendingWeeklyNewsLink, shareWeeklyNews } from "@/lib/weekly-news-link";
import { nextEdition, publishWeeklyNews, validArticle, weeklyNewsReport } from "@/lib/weekly-news-service";

export const runtime = "nodejs";

function reply(data: Record<string, unknown>, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

// A dedicated machine signature binds every field, including the league and
// purpose. This endpoint accepts neither admin cookies nor scheduler credentials.
export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const denied = () => reply({ ok: false, error: "Unauthorized" }, 401);
  if (!auth?.startsWith("WeeklyNews ") || !discordMutationsAllowed()) return denied();
  const media = requireJsonContentType(req);
  if (media) return media;
  const parsed = await readBoundedJsonObject(req, 20 * 1024);
  if (!parsed.ok) return parsed.response;
  const { region } = LEAGUE_CONFIG;
  const input = parsed.value;
  if (!validWeeklyNewsSignature(auth, input, region, Date.now())) return denied();

  const signal = req.signal;
  try {
    if (input.action === "check") {
      const due = await nextEdition();
      return reply({ ok: true, region, ready: !!due, deliveryDue: !!await pendingWeeklyNewsLink() });
    }
    if (input.action === "report") {
      return reply({ ok: true, region, report: await weeklyNewsReport(signal) });
    }
    if (input.action === "deliver") {
      const delivery = await deliverWeeklyNewsLink(signal) ?? "skipped";
      if (delivery !== "skipped") revalidatePath("/admin", "layout");
      return reply({ ok: true, region, delivery });
    }
    const article = input.article;
    if (input.action !== "publish" || !validArticle(article)) {
      return reply({ ok: false, error: "invalid" });
    }
    const result = await publishWeeklyNews(article, signal);
    if (result !== "published") return reply({ ok: false, error: result });
    revalidatePath("/");
    revalidatePath("/news");
    revalidatePath("/admin", "layout");
    const id = article.edition;
    const delivery = await shareWeeklyNews({ id, discordMessageId: null }, signal);
    return reply({ ok: true, region, delivery, url: resolveSiteUrl() + "/news?post=" + id + "#" + id });
  } catch {
    // No untrusted message content, article text or auth material in logs.
    return reply({ ok: false, error: "unavailable" }, 503);
  }
}
