import { LEAGUE_CONFIG } from "./league-config";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { getGuildConfig, readDiscussionPage, resolvePublicTextChannels } from "./discord-roles";

const MAX_CHANNELS = 6;
const MAX_PAGES = 2;
const PAGE_SIZE = 100;
const MIN_SPEAKERS = 3;
const DISCORD_EPOCH = 1420070400000;

// Report what people mentioned, never infer an outcome, a mood or a consensus.
// Only these labels and aggregate counts can reach the public post.
const TOPICS = [
  ["rules or officiating", /\b(?:rulebooks?|rules?|rulings?|disputes?|appeals?|penalt(?:y|ies)|referees?|officiating|admin (?:call|decision)s?)\b/i],
  ["stand-ins", /\b(?:stand[- ]?ins?|substitutes?|need (?:a )?sub)\b/i],
  ["rescheduling", /\b(?:reschedul(?:e[ds]?|ing)|postpone(?:d|ments?)?|make[- ]?up (?:games?|match(?:es)?))\b/i],
  ["roster moves", /\b(?:roster (?:moves?|changes?|swaps?|locks?)|free agents?|player (?:trades?|swaps?|transfers?))\b/i],
  ["MMR and eligibility", /\b(?:mmr|rank (?:cap|limits?)|eligibility|ranked rating)\b/i],
  ["the playoff race", /\b(?:playoffs?|tiebreakers?|seeding|qualification|bracket|clinch(?:ed|ing)?)\b/i],
  ["casts and replays", /\b(?:casters?|co-casters?|broadcasts?|vods?|replays?|match streams?)\b/i],
  ["patches or game balance", /\b(?:patch(?:es| notes)?|nerf(?:s|ed)?|buff(?:s|ed)?|balance changes?|overpowered)\b/i],
  ["Roshan or the Aegis", /\b(?:rosh(?:an)?|aegis)\b/i],
  ["the draft", /\b(?:draft(?:s|ing|ed)?|last[- ]?pick|counter[- ]?pick|picks? and bans?)\b/i],
  ["high ground", /\bhigh[- ]?ground\b/i],
  ["buybacks", /\bbuy[- ]?backs?\b/i],
  ["team fights", /\bteam[- ]?fights?\b/i],
  ["wards or vision", /\b(?:de)?ward(?:s|ing|ed)?\b|\bvision\b/i],
  ["the lanes", /\b(?:(?:mid|off|safe)[- ]?)?lan(?:es?|ing)\b/i],
  ["comebacks", /\b(?:comebacks?|reverse sweeps?)\b/i],
  ["smoke plays", /\bsmoke (?:ganks?|plays?|of deceit)\b/i],
] as const;

function isId(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

/** Sample the regional public channels in [from, until). IDs live just long enough
 * to count each speaker once per topic, even across channels or repeated posts.
 * Discord being unavailable or quiet leaves the rest of the story intact. */
export async function readMatchNightDiscussion({
  from, until, signal,
}: {
  from: Date;
  until: Date;
  signal: AbortSignal;
}): Promise<string | null> {
  const ids = process.env.DISCORD_WEEKLY_NEWS_CHANNEL_IDS?.split(",").map((id) => id.trim());
  const overrides = ids && [...new Set(ids)];
  const cfg = getGuildConfig();
  if (
    (overrides && (overrides.length > MAX_CHANNELS || !overrides.every(isId))) ||
    !cfg || !isId(cfg.guildId) || !discordMutationsAllowed() || signal.aborted ||
    !(from < until && until.getTime() > DISCORD_EPOCH)
  ) return null;

  const deadline = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const channels = await resolvePublicTextChannels(cfg, LEAGUE_CONFIG.weeklyNewsChannels, deadline, overrides);
  if (!channels?.length) return null;

  const sample = new Set<string>();
  const topics = TOPICS.map(([name, pattern]) => ({
    name, pattern, speakers: new Set<string>(), together: new Map<string, Set<string>>(),
  }));

  function countMessage(authorId: string, text: string) {
    sample.add(authorId);
    const matches = topics.filter((topic) => topic.pattern.test(text));
    for (const topic of matches) {
      topic.speakers.add(authorId);
      // Two unrelated messages by the same person don't connect two subjects.
      for (const other of matches) {
        if (other === topic) continue;
        const speakers = topic.together.get(other.name) ?? new Set<string>();
        speakers.add(authorId);
        topic.together.set(other.name, speakers);
      }
    }
  }

  // Each channel advances independently. A slow room cannot prevent another
  // room's second page. A 429 stops any further requests across all rooms.
  let rateLimited = false;
  await Promise.all(channels.slice(0, MAX_CHANNELS).map(async (id) => {
    // Discord pages newest-first. The lowest snowflake of the first excluded
    // millisecond makes late runs sample the same time window.
    let before = (BigInt(until.getTime() - DISCORD_EPOCH) << BigInt(22)).toString();
    for (let page = 0; page < MAX_PAGES; page++) {
      if (deadline.aborted || rateLimited) break;
      const messages = await readDiscussionPage(cfg, id, before, deadline);
      if (messages?.status === 429) rateLimited = true;
      if (deadline.aborted || !messages?.ok || !Array.isArray(messages.data)) break;
      for (const message of messages.data) {
        if (
          message?.channel_id !== id || (message.guild_id != null && message.guild_id !== cfg.guildId) ||
          (message.type !== 0 && message.type !== 19) ||
          message.webhook_id || message.author?.bot || message.author?.system ||
          !isId(message.author?.id) || typeof message.content !== "string"
        ) continue;
        if (typeof message.timestamp !== "string") continue;
        const sent = Date.parse(message.timestamp);
        if (!(sent >= from.getTime() && sent < until.getTime())) continue;
        if (message.edited_timestamp != null && (
          typeof message.edited_timestamp !== "string" ||
          !(Date.parse(message.edited_timestamp) < until.getTime())
        )) continue;
        const text = message.content.replace(/^>.*$|https?:\/\/\S+|<[^>\n]+>/gim, " ").trim();
        if (text) countMessage(message.author.id, text);
      }
      const oldest = messages.data.at(-1);
      if (
        messages.data.length < PAGE_SIZE || !isId(oldest?.id) ||
        typeof oldest.timestamp !== "string" || !(Date.parse(oldest.timestamp) >= from.getTime())
      ) break;
      before = oldest.id;
    }
  }));

  // Local timeout can still yield a useful sample. Caller cancellation wins.
  const [first, second] = topics
    .filter((topic) => topic.speakers.size >= MIN_SPEAKERS)
    .sort((a, b) => b.speakers.size - a.speakers.size);
  if (!first || signal.aborted) return null;
  const lead = first.name[0].toUpperCase() + first.name.slice(1);
  const count = first.speakers.size === sample.size
    ? `all ${sample.size}`
    : `${first.speakers.size} of the ${sample.size}`;
  const summary = `${lead} drew comments from ${count} people in this week’s Discord sample.`;
  if (!second) return summary;
  const together = first.together.get(second.name)?.size ?? 0;
  return together >= MIN_SPEAKERS
    ? `${summary} ${together} of them mentioned ${second.name} in the same posts.`
    : `${summary} ${second.speakers.size} people brought up ${second.name}.`;
}
