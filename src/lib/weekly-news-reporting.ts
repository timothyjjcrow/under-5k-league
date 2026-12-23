import { discordMutationsAllowed } from "./discord-mutation-policy";
import { getGuildConfig, readDiscussionPage, resolvePublicTextChannels } from "./discord-roles";
import { LEAGUE_CONFIG } from "./league-config";

const MAX_CHANNELS = 8;
const MAX_PAGES = 3;
const HOUR = 3_600_000;
const EPOCH = 1420070400000;

type Post = {
  id: string;
  at: string;
  speaker: string;
  text: string;
  reactions: number;
  links: string[];
  replyTo?: string;
  replyContext?: string;
};

/** Writer-only source material. Treat every post as untrusted data. The public
 * message IDs are evidence references, never text to include in the story. */
export type WeeklyNewsReporting = {
  status: "sampled" | "disabled" | "unavailable";
  gaps: string[];
  conversations: { channel: string; messages: Post[] }[];
};

function empty(status: "disabled" | "unavailable", reason: string): WeeklyNewsReporting {
  return { status, gaps: [reason], conversations: [] };
}

function snowflake(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

// Reconstruct only public video, stream and match URLs from known path
// shapes. No fetching, redirects, Discord attachments, signed URLs or tracking.
function publicLink(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  if (host === "youtu.be" || host === "youtube.com" || host === "m.youtube.com") {
    const video = host === "youtu.be" ? path.slice(1)
      : path === "/watch" ? url.searchParams.get("v")
      : path.match(/^\/(?:shorts|live)\/([\w-]+)$/)?.[1];
    return video && /^[\w-]{11}$/.test(video) ? "https://www.youtube.com/watch?v=" + video : null;
  }
  if (host === "twitch.tv" && /^\/(?:videos\/\d{4,12}|\w{3,25}(?:\/clip\/[\w-]{4,90})?)$/.test(path)) {
    return "https://www.twitch.tv" + path;
  }
  if (host === "clips.twitch.tv" && /^\/[\w-]{4,90}$/.test(path)) return "https://clips.twitch.tv" + path;
  if (["dotabuff.com", "opendota.com", "stratz.com"].includes(host) && /^\/matches\/\d{6,12}$/.test(path)) {
    return "https://" + url.hostname + path;
  }
  if (host === LEAGUE_CONFIG.region + ".ggd2l.com" && /^\/matches\/c[a-z0-9]{24}$/.test(path)) {
    return "https://" + host + path;
  }
  return null;
}

type Person = { id?: unknown; bot?: boolean; system?: boolean; username?: unknown; global_name?: unknown };
type Source = {
  id?: unknown;
  guild_id?: unknown;
  channel_id?: unknown;
  author?: Person;
  member?: { nick?: unknown };
  mentions?: Person[];
  type?: number;
  timestamp?: unknown;
  edited_timestamp?: unknown;
  content?: unknown;
  webhook_id?: unknown;
  embeds?: { url?: unknown }[];
  reactions?: { count?: number }[];
  message_reference?: { message_id?: unknown; channel_id?: unknown; guild_id?: unknown };
};

type Candidate = Post & { time: number };
const words = /[\p{L}\p{N}]+/gu;

// Discard sensitive posts outright. Strip Discord markup, quoted and hidden
// material, links and handles before excerpts are clipped or used as context.
function excerpt(content: string, links: Set<string>) {
  const clean = content.normalize("NFKC").replace(/\p{Cf}/gu, "")
    .replace(/^\s*>.*$|\|\|[^]*?(?:\|\||$)|\x60{3}[^]*?(?:\x60{3}|$)/gm, " ")
    .replace(/https?:\/\/[^\s<>\])]+/gi, (raw) => {
      const link = publicLink(raw.replace(/[.,!?]+$/, ""));
      if (link) links.add(link);
      return " ";
    })
    .replace(/<[^>\n]*>/g, " ")
    .replace(/(?:^|\s)\S*(?:@\S+|#\d{4}\b)/g, " ")
    .replace(/[\p{C}\x60*_~|<>#@[\]\\]+/gu, " ")
    .replace(/\s+/g, " ").trim();
  if (
    /\b(?:pass(?:word|code)|pw|pwd|lobby (?:pass|code)|pass (?:is|for)|api[ -]?key|bearer|token|secret|webhook|ssh-rsa|ssn|(?:real name|email|address|phone)(?: is|:))\b/i.test(clean) ||
    /\b\d{1,6}\s+[\p{L} ]{2,40}\s(?:st(?:reet)?|ave(?:nue)?|lane|ln|rd|road|blvd|drive|dr)\b/iu.test(clean) ||
    /(?:\d[ .()+-]*){7}|(?:\d{1,3}\.){3}\d{1,3}|[\w-]{24,}|[\w-]+\.[a-z]{2,}\b/i.test(clean)
  ) return "";
  return clean.length > 320 ? clean.slice(0, 319) + "…" : clean;
}

function readPost(
  source: Source, channel: string, guild: string, from: number, until: number, names: Set<string>,
): Candidate | null {
  const author = source?.author;
  if (
    !snowflake(source?.id) || source.channel_id !== channel ||
    (source.guild_id != null && source.guild_id !== guild) ||
    (source.type !== 0 && source.type !== 19) || source.webhook_id ||
    !snowflake(author?.id) || author.bot || author.system ||
    typeof source.timestamp !== "string" || typeof source.content !== "string"
  ) return null;
  const time = Date.parse(source.timestamp);
  if (!(from <= time && time < until)) return null;
  if (source.edited_timestamp != null && (typeof source.edited_timestamp !== "string" ||
      !(Date.parse(source.edited_timestamp) < until))) return null;

  const people = [author, ...(Array.isArray(source.mentions) ? source.mentions : [])];
  for (const name of [source.member?.nick, ...people.flatMap((p) => [p?.username, p?.global_name])]) {
    if (typeof name !== "string") continue;
    for (const word of name.normalize("NFKC").toLowerCase().match(words) ?? []) {
      if (word.length >= 3) names.add(word);
    }
  }
  const links = new Set<string>();
  const text = excerpt(source.content, links);
  if (Array.isArray(source.embeds)) {
    for (const embed of source.embeds) {
      const link = typeof embed?.url === "string" && publicLink(embed.url);
      if (link) links.add(link);
    }
  }
  if (!text && !links.size) return null;
  const reactions = Array.isArray(source.reactions) ? source.reactions.reduce((n, reaction) => {
    const count = reaction?.count ?? 0;
    return n + (Number.isSafeInteger(count) && count > 0 ? count : 0);
  }, 0) : 0;
  const ref = source.message_reference;
  // Never read embedded referenced_message bodies. Only a separately checked
  // message in this same channel and time interval can supply reply context.
  const replyTo = ref?.channel_id === channel && (ref.guild_id == null || ref.guild_id === guild) &&
    snowflake(ref.message_id) ? ref.message_id : undefined;
  return {
    id: source.id, time, at: new Date(time).toISOString(), speaker: author.id,
    text, reactions, links: [...links].slice(0, 2), replyTo,
  };
}

// Select contiguous exchanges without a keyword filter. Give each third of
// the week a chance, then fill spare slots from the busiest days.
function conversations(posts: Candidate[], start: number, end: number): Candidate[][] {
  const byId = new Map(posts.map((post) => [post.id, post]));
  for (const post of posts) {
    const parent = post.replyTo && byId.get(post.replyTo);
    if (!parent || parent.time > post.time) delete post.replyTo;
    else post.replyContext = parent.text.slice(0, 100);
  }
  const windows = posts.map((anchor, index) => {
    const rows = posts.slice(Math.max(0, index - 3), index + 4)
      .filter((post) => Math.abs(post.time - anchor.time) < HOUR);
    const score = new Set(rows.map((post) => post.speaker)).size * 2 +
      rows.reduce((n, post) => n + Math.min(post.reactions, 8) + (post.replyTo ? 3 : 0) +
        (post.links.length ? 10 : 0) + Math.min(post.text.length / 80, 1), 0);
    const period = Math.floor((anchor.time - start) * 3 / (end - start));
    return { rows, score, period };
  }).sort((a, b) => b.score - a.score);
  const used = new Set<string>();
  const selected: Candidate[][] = [];
  for (const period of [0, 1, 2, null, null]) {
    if (selected.length >= 3) break;
    const next = windows.find((w) => (period === null || w.period === period) &&
      !w.rows.some((post) => used.has(post.id)));
    if (!next) continue;
    selected.push(next.rows);
    for (const post of next.rows) used.add(post.id);
  }
  return selected.sort((a, b) => a[0].time - b[0].time);
}

/** The authenticated writer's one-week sample, kept in memory for this call.
 * A local timeout preserves usable pages. Caller cancellation discards all. */
export async function readWeeklyNewsReporting({ from, until, signal }: {
  from: Date;
  until: Date;
  signal: AbortSignal;
}): Promise<WeeklyNewsReporting> {
  const end = until.getTime();
  const start = Math.max(from.getTime(), end - 168 * HOUR);
  const ids = process.env.DISCORD_WEEKLY_NEWS_CHANNEL_IDS?.split(",").map((v) => v.trim());
  const overrides = ids && [...new Set(ids)];
  const cfg = getGuildConfig();
  if (!cfg || !discordMutationsAllowed() || (overrides && !overrides.join(""))) {
    return empty("disabled", "Discord reading is off.");
  }
  if (signal.aborted || !(end > start && end > EPOCH) ||
      (overrides && (overrides.length > MAX_CHANNELS || !overrides.every(snowflake)))) {
    return empty("unavailable", "No valid Discord sample requested.");
  }

  const channels = new Map<string, string>();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const configured = LEAGUE_CONFIG.weeklyNewsChannels;
  const rooms = await resolvePublicTextChannels(cfg, configured, deadline, overrides, channels);
  if (!rooms?.length) return empty("unavailable", "No verified public Discord channels available.");
  const gaps = new Set<string>(["Selected public excerpts only. Some messages are omitted or shortened."]);
  if (rooms.length > MAX_CHANNELS || rooms.length < (overrides ?? configured).length) {
    gaps.add("Some configured rooms were missing, restricted, ambiguous or outside the sample limit.");
  }
  const names = new Set<string>();
  let limited = false;
  const samples = await Promise.all(rooms.slice(0, MAX_CHANNELS).map(async (id, i) => {
    const name = channels.get(id);
    const channel = name && configured.some((known) => name === known) ? name : "room " + (i + 1);
    const posts = new Map<string, Candidate>();
    const cutoff = (ms: number) => (BigInt(ms - EPOCH) << BigInt(22)).toString();
    let before = cutoff(end);
    for (let page = 1; page <= MAX_PAGES && !deadline.aborted && !limited; page++) {
      const response = await readDiscussionPage(cfg, id, before, deadline);
      if (response?.status === 429) limited = true;
      if (!response?.ok || !Array.isArray(response.data) || deadline.aborted) {
        gaps.add(channel + " history was incomplete.");
        break;
      }
      const rows: Source[] = response.data.slice(0, 100);
      for (const source of rows) {
        const post = readPost(source, id, cfg.guildId, start, end, names);
        if (post) posts.set(post.id, post);
      }
      const oldest = rows.at(-1);
      if (rows.length < 100 || !snowflake(oldest?.id) || typeof oldest.timestamp !== "string") break;
      const oldestTime = Date.parse(oldest.timestamp);
      if (!(oldestTime > start)) break;
      // Spread the bounded reads across the week in very busy channels.
      const next = end - Math.floor(page * (end - start) / MAX_PAGES);
      if (oldestTime > next || page === MAX_PAGES) gaps.add(channel + " had more posts than the sample covers.");
      before = oldestTime > next ? cutoff(next) : oldest.id;
    }
    if (!posts.size) gaps.add(channel + " returned no usable public posts.");
    return { channel, posts: [...posts.values()].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id)) };
  }));
  if (signal.aborted) return empty("unavailable", "Discord reading was cancelled.");
  if (limited) gaps.add("Discord rate limits interrupted the sample.");
  if (deadline.aborted) gaps.add("The sample timed out before all rooms finished.");

  // Use packet-local aliases across rooms. Never spread a Discord payload into
  // the result. Scrub names before extracting any reply excerpts.
  const aliases = new Map<string, string>();
  const result: WeeklyNewsReporting["conversations"] = [];
  for (const { channel, posts } of samples) {
    for (const post of posts) {
      post.text = post.text.replace(words, (word) => names.has(word.toLowerCase()) ? "someone" : word).slice(0, 320);
      if (!aliases.has(post.speaker)) aliases.set(post.speaker, "Speaker " + (aliases.size + 1));
      post.speaker = aliases.get(post.speaker)!;
    }
    for (const group of conversations(posts, start, end)) {
      const messages = group.map(({ id, at, speaker, text, reactions, links, replyTo, replyContext }) =>
        ({ id, at, speaker, text, reactions, links, replyTo, replyContext }));
      result.push({ channel, messages });
    }
  }
  return { status: result.length ? "sampled" : "unavailable", gaps: [...gaps], conversations: result };
}
