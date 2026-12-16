import { createHash } from "node:crypto";
import { escapeDiscordText } from "./discord-escape";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { deleteCommunityLink, getGuildConfig, postCommunityLink } from "./discord-roles";
import { weeklyHighlightsPath } from "./highlights";
import { LEAGUE_CONFIG } from "./league-config";
import {
  newsDiscordCopy, newsDiscordPostingMark, parseWeeklyNewsId, WEEKLY_NEWS_PREFIX,
} from "./news";
import { prisma } from "./prisma";
import { isRecordNotFound } from "./prisma-errors";
import { resolveSiteUrl } from "./site-url";

const HOUR = 3_600_000;
const RETRY = "retry:";

// The link contains no headline or body, so it remains correct on every edit.
// One NewsPost is both the story and the durable delivery record.
async function changeLinkState(id: string, expected: string | null, value: string) {
  try {
    await prisma.newsPost.update({
      where: { id, discordMessageId: expected },
      data: { discordMessageId: value },
      select: { id: true },
    });
    return true;
  } catch (error) {
    if (isRecordNotFound(error)) return false;
    throw error;
  }
}

export async function shareWeeklyNews(
  post: { id: string; discordMessageId: string | null },
  signal: AbortSignal,
): Promise<"sent" | "retry" | "uncertain" | "skipped"> {
  const { id, discordMessageId } = post;
  const edition = parseWeeklyNewsId(id);
  const now = Date.now();
  const copy = newsDiscordCopy(discordMessageId, now);
  if (!edition || signal.aborted || !discordMutationsAllowed() ||
      copy.state === "posted" || (copy.state === "posting" && !copy.interrupted)) {
    return "skipped";
  }
  const origin = resolveSiteUrl();
  if (!getGuildConfig() || !origin.startsWith("https://")) return "retry";
  // Resolve the optional link before claiming delivery. A failed read must
  // never leave a "posting" marker for a message we haven't attempted.
  const hasClip = await prisma.highlight.findFirst({
    where: { status: "APPROVED", match: edition }, select: { id: true },
  });
  if (signal.aborted) return "skipped";
  const mark = newsDiscordPostingMark(now);
  if (!await changeLinkState(id, discordMessageId, mark)) return "skipped";
  const nonce = createHash("sha256").update(`${origin}/${id}`).digest("hex").slice(0, 24);
  const content = `📰 **${escapeDiscordText(LEAGUE_CONFIG.name, 80)} · Week ${edition.week} recap**\n<${origin}/news?post=${id}#${id}>` +
    (hasClip ? `\n🎬 **Clip of the week** · <${origin}${weeklyHighlightsPath(edition)}>` : "");
  const result = await postCommunityLink(content, nonce, AbortSignal.any([
    signal, AbortSignal.timeout(4000),
  ]));
  if (result === "uncertain") return result;
  if (result === "retry") {
    await changeLinkState(id, mark, RETRY + new Date(now + HOUR).toISOString());
    return result;
  }
  if (!await changeLinkState(id, mark, result.messageId)) {
    // The admin removed the post while Discord was answering.
    await deleteCommunityLink(result.messageId);
    return "skipped";
  }
  return "sent";
}

/** Follow up on a committed post even after a crash or a lost connection.
 * A mark left mid-POST needs a human check in the channel before resending.
 * A confirmed refusal before delivery can safely retry for up to two days. */
export async function pendingWeeklyNewsLink() {
  const now = new Date(Date.now());
  return prisma.newsPost.findFirst({
    where: {
      id: { startsWith: WEEKLY_NEWS_PREFIX },
      createdAt: { gt: new Date(now.getTime() - 48 * HOUR) },
      OR: [
        { discordMessageId: null },
        { discordMessageId: { startsWith: RETRY, lte: RETRY + now.toISOString() } },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, discordMessageId: true },
  });
}

export async function deliverWeeklyNewsLink(signal: AbortSignal) {
  if (signal.aborted) return;
  const post = await pendingWeeklyNewsLink();
  if (post) return shareWeeklyNews(post, signal);
}
