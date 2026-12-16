import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteNewsPost, updateNewsPost } from "@/app/actions/news";
import { getSessionUser, requireAdmin } from "@/lib/auth";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { newsDiscordCopy, weeklyNewsId } from "@/lib/news";
import { prisma } from "@/lib/prisma";
import { generateKeyPairSync, sign } from "node:crypto";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/weekly-news/route";
import { weeklyNewsKey } from "@/lib/settings";
import { deliverWeeklyNewsLink, shareWeeklyNews } from "@/lib/weekly-news-link";
import { nextEdition, weeklyNewsReport, publishWeeklyNews as publish } from "@/lib/weekly-news-service";
import { makeSeason, makeTeam, makeUser, raceN, sessionFor } from "./factories";

vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn(), getSessionUser: vi.fn() }));

const keys = generateKeyPairSync("ed25519");
async function request(action: string, article?: unknown, tamper = false) {
  const payload = JSON.stringify({ region: LEAGUE_CONFIG.region, action, issuedAt: Date.now(), article });
  const signature = sign(null, Buffer.from(payload), keys.privateKey).toString("base64url");
  return POST(new NextRequest(origin + "/api/weekly-news", {
    method: "POST",
    headers: { authorization: "WeeklyNews " + signature, "content-type": "application/json" },
    body: tamper ? payload.replace("report", "deliver") : payload,
  }));
}

function write(report: NonNullable<Awaited<ReturnType<typeof weeklyNewsReport>>>) {
  const { edition, revision, discord, gamesReport } = report;
  const sources = discord.conversations.flatMap((c) => c.messages.map((m) => m.ref));
  return {
    edition, revision, sources,
    title: gamesReport.round + " · The Owls took the long way home",
    body: "The Owls won 1–0.\n\n## Inside the games\nA win in a single game was all it took." +
      (sources.length ? "\n\n## Around Discord\nBuybacks came up during the postgame." : ""),
  };
}
async function publishWeeklyNews(signal: AbortSignal, nowMs = Date.now()) {
  const packet = await weeklyNewsReport(signal, nowMs);
  return !!packet && (await publish(write(packet), signal, nowMs)) === "published";
}

const HOUR = 3600_000;
const signal = new AbortController().signal;
const guild = "110000000000000001";
const discussion = "110000000000000002";
const target = "110000000000000003";
const message = "110000000000000004";
const origin = `https://${LEAGUE_CONFIG.region}.example.org`;
const fetchMock = vi.fn<typeof fetch>();
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
const latest = () => prisma.newsPost.findFirstOrThrow();
let beforeRead: (() => Promise<void>) | undefined;
let postResponse: () => Promise<Response>;
const success = async () => Response.json({ id: message, channel_id: target });

beforeEach(async () => {
  const session = sessionFor(await makeUser("Reporter", "ADMIN"));
  vi.mocked(requireAdmin).mockResolvedValue(session);
  vi.mocked(getSessionUser).mockResolvedValue(session);
  vi.stubEnv("WEEKLY_NEWS_PUBLIC_KEY", keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"));
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", origin);
  vi.stubEnv("DISCORD_WEBHOOK_URL", "");
  vi.stubEnv("DISCORD_BOT_TOKEN", "test-only");
  vi.stubEnv("DISCORD_GUILD_ID", guild);
  vi.stubEnv("DISCORD_WEEKLY_NEWS_CHANNEL_IDS", undefined);
  vi.stubEnv("DISCORD_API_BASE", undefined);
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubGlobal("fetch", fetchMock);
  postResponse = success;
  beforeRead = undefined;
  fetchMock.mockReset().mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname.replace("/api/v10", "");
    if (path === `/guilds/${guild}/roles`) return Response.json([{ id: guild, permissions: "66560" }]);
    if (path === `/guilds/${guild}/channels`) {
      const defaults = { guild_id: guild, type: 0, permission_overwrites: [] };
      return Response.json([
        { ...defaults, id: discussion, name: "general" },
        { ...defaults, id: target, name: "community-content" },
      ]);
    }
    if (path === `/channels/${target}/messages` && init?.method === "GET") return Response.json([]);
    if (path === `/channels/${discussion}/messages`) {
      await beforeRead?.();
      return Response.json([1, 2, 3].map((n) => ({
        id: `51000000000000000${n}`, channel_id: discussion, author: { id: `49000000000000000${n}` }, type: 0,
        timestamp: new Date(Date.now() - 2 * HOUR).toISOString(),
        content: "Someone raged about the buybacks. Don't print this quote!",
      })));
    }
    if (path === `/channels/${target}/messages` && init?.method === "POST") return postResponse();
    if (path === `/channels/${target}/messages/${message}` && init?.method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected network call");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function fixture(age = 2 * HOUR) {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeTeam(season.id, "Owls", 0);
  const away = await makeTeam(season.id, "Falcons", 1);
  return prisma.match.create({
    data: {
      seasonId: season.id, week: 2, homeTeamId: home.id, awayTeamId: away.id,
      homeScore: 1, awayScore: 0, bestOf: 1, winnerTeamId: home.id,
      status: "COMPLETED", completedAt: new Date(Date.now() - age),
    },
  });
}

describe("weekly league news", () => {
  it("takes a signed agent story, shares only a quiet permalink, then stays quiet", async () => {
    const match = await fixture();
    const id = weeklyNewsId(match.seasonId, "REGULAR", 2);
    const lines = Array.from({ length: 10 }, (_, index) => ({
      userId: `player-${index}`, heroId: index + 1, isRadiant: index < 5,
      teamId: index < 5 ? match.homeTeamId : match.awayTeamId, kills: 2, deaths: 1, assists: 10,
    }));
    await prisma.game.create({ data: {
      dotaMatchId: "99999999", matchId: match.id, radiantWin: true,
      radiantTeamId: match.homeTeamId, direTeamId: match.awayTeamId,
      winnerTeamId: match.homeTeamId, players: JSON.stringify(lines),
    } });
    expect((await request("report", undefined, true)).status).toBe(401);
    expect(await (await request("check")).json()).toMatchObject({ ready: true, deliveryDue: false });
    expect(fetchMock).not.toHaveBeenCalled();
    const response = await request("report");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const { report } = await response.json();
    expect(report.gamesReport.results[0]).toMatchObject({ home: "Owls", score: "1–0", away: "Falcons" });
    expect(report.discord.conversations[0].messages[0].text).toContain("buybacks");
    expect(await prisma.newsPost.count()).toBe(0);
    const story = write(report);
    expect(await (await request("publish", story)).json()).toMatchObject({ ok: true, delivery: "sent" });
    const post = await latest();
    expect(post).toMatchObject({ id, pinned: false, authorId: null, discordMessageId: message });
    expect(post.body).toBe(story.body);
    expect(post.body).toContain("Inside the games");
    expect(post.body).toMatch(/Around Discord\nBuybacks/);
    expect(post.body).not.toMatch(/Don't print|raged|4900000/);
    expect(await prisma.setting.findUnique({ where: { key: weeklyNewsKey(match.seasonId, 2) } }))
      .toMatchObject({ value: id });
    expect(await (await request("publish", story)).json()).toMatchObject({ ok: false, error: "stale" });
    expect(await (await request("check")).json()).toMatchObject({ ready: false, deliveryDue: false });
    expect(posts()).toHaveLength(1);
    const payload = JSON.parse(String(posts()[0][1]?.body));
    expect(payload).toMatchObject({ allowed_mentions: { parse: [] }, flags: 4096, enforce_nonce: true });
    expect(payload.content).toContain(`${origin}/news?post=${id}#${id}`);
    expect(payload.content).not.toMatch(/Owls|@|highlights/);
    expect(await prisma.newsPost.count()).toBe(1);
  });

  it("links the ranked weekly gallery without copying clip details or changing the published story", async () => {
    const match = await fixture();
    await publishWeeklyNews(signal);
    const post = await latest();
    const author = await makeUser("Streamer");
    const clip = await prisma.highlight.create({
      data: {
        matchId: match.id, clipId: "SecretSlug", title: "@everyone", broadcaster: "SecretStreamer",
        creator: "SecretFan", duration: 23, submittedById: author.id, gameNumber: 1,
        momentId: "SecretMoment", status: "APPROVED",
      },
    });
    expect(await deliverWeeklyNewsLink(signal)).toBe("sent");
    const payload = JSON.parse(String(posts()[0][1]?.body));
    expect(payload).toMatchObject({ allowed_mentions: { parse: [] }, flags: 4096, enforce_nonce: true });
    expect(payload.content).toContain(`${origin}/news?post=${post.id}#${post.id}`);
    expect(payload.content).toContain(`<${origin}/highlights?season=${match.seasonId}&phase=REGULAR&week=2>`);
    expect(payload.content).not.toMatch(/Secret|@|clip=|moment=/);
    await prisma.highlight.update({ where: { id: clip.id }, data: { status: "WITHDRAWN" } });
    await deliverWeeklyNewsLink(signal);
    expect(posts()).toHaveLength(1);
    expect(await latest()).toMatchObject({ title: post.title, body: post.body, discordMessageId: message });
  });

  it("omits a gallery link for pending clips and approved clips outside the edition", async () => {
    const match = await fixture();
    await publishWeeklyNews(signal);
    const author = await makeUser("Streamer");
    const playoff = await prisma.match.create({
      data: { seasonId: match.seasonId, homeTeamId: match.homeTeamId, awayTeamId: match.awayTeamId,
        week: match.week, phase: "PLAYOFF" },
    });
    for (const series of [match, playoff]) {
      await prisma.highlight.create({
        data: {
          matchId: series.id, clipId: series.id, title: "Play", broadcaster: "Streamer", creator: "Fan",
          duration: 23, submittedById: author.id, gameNumber: 1, momentId: series.id,
          status: series.id === match.id ? "PENDING" : "APPROVED",
        },
      });
    }
    expect(await deliverWeeklyNewsLink(signal)).toBe("sent");
    expect(JSON.parse(String(posts()[0][1]?.body)).content).not.toContain("highlights");
  });

  it("rejects a changed score, unsupported source, external URL, mention or different week", async () => {
    const match = await fixture();
    const packet = (await weeklyNewsReport(signal))!;
    const article = write(packet);
    expect(await publish({ ...article, body: "Ping @everyone" }, signal)).toBe("invalid");
    expect(await publish({ ...article, body: "https://other.invalid/ad" }, signal)).toBe("links");
    expect(await publish({ ...article, sources: ["b".repeat(20)] }, signal)).toBe("sources");
    expect(await publish({ ...article, edition: "weekly-REGULAR-1-other" }, signal)).toBe("stale");
    await prisma.match.update({ where: { id: match.id }, data: {
      homeScore: 0, awayScore: 1, winnerTeamId: match.awayTeamId,
    } });
    expect(await publish(article, signal)).toBe("stale");
    expect(await nextEdition()).not.toBeNull();
    expect(await prisma.newsPost.count()).toBe(0);
    expect(posts()).toHaveLength(0);
  });

  it("waits for a moved match and restarts the hour on a later completion", async () => {
    const first = await fixture();
    const { seasonId, homeTeamId, awayTeamId } = first;
    const other = await prisma.match.create({ data: {
      seasonId, homeTeamId, awayTeamId, week: 2, scheduledAt: new Date(Date.now() + HOUR),
    } });
    expect(await publishWeeklyNews(signal)).toBe(false);
    const completedAt = new Date(Date.now() + 2 * HOUR);
    await prisma.match.update({ where: { id: other.id }, data: {
      status: "COMPLETED", completedAt, winnerTeamId: homeTeamId, homeScore: 1,
    } });
    expect(await publishWeeklyNews(signal, +completedAt + HOUR - 1)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await publishWeeklyNews(signal, +completedAt + HOUR)).toBe(true);
  });

  it("rechecks a reopening while Discord is being read and respects cancellation", async () => {
    const { id } = await fixture();
    expect(await publishWeeklyNews(AbortSignal.abort())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    beforeRead = async () => {
      await prisma.match.update({ where: { id }, data: { status: "LIVE", completedAt: null } });
    };
    expect(await publishWeeklyNews(signal)).toBe(false);
    expect(await prisma.newsPost.count()).toBe(0);
    expect(await prisma.setting.count({ where: { key: { startsWith: "weeklyNews:" } } })).toBe(0);
  });

  it("stays regional and publishes once even if Discord is unreachable, then respects edits and deletion", async () => {
    await fixture();
    fetchMock.mockRejectedValue(new Error("unavailable"));
    expect((await raceN(2, () => publishWeeklyNews(signal))).filter(Boolean)).toHaveLength(1);
    const { id, body } = await latest();
    expect(body).not.toContain("Around Discord");
    const edit = new FormData();
    edit.set("postId", id);
    edit.set("title", "A correction");
    edit.set("body", "A corrected recap");
    await updateNewsPost({}, edit);
    expect(await publishWeeklyNews(signal)).toBe(false);
    expect((await latest()).title).toBe("A correction");
    await deleteNewsPost({}, edit);
    expect(await publishWeeklyNews(signal)).toBe(false);
    expect(await prisma.newsPost.count()).toBe(0);
  });

  it("holds a refused link, then retries just once even with competing senders", async () => {
    await fixture();
    await publishWeeklyNews(signal);
    postResponse = async () => new Response(null, { status: 429 });
    expect(await deliverWeeklyNewsLink(signal)).toBe("retry");
    await deliverWeeklyNewsLink(signal);
    expect(posts()).toHaveLength(1);
    postResponse = success;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * HOUR);
    await raceN(2, () => deliverWeeklyNewsLink(signal));
    expect(posts()).toHaveLength(2);
    expect((await latest()).discordMessageId).toBe(message);
  });

  it("leaves an uncertain delivery for manual review and never uses a webhook or a ping on retry", async () => {
    await fixture();
    await publishWeeklyNews(signal);
    postResponse = async () => { throw new Error("response lost"); };
    expect(await deliverWeeklyNewsLink(signal)).toBe("uncertain");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * HOUR);
    await deliverWeeklyNewsLink(signal);
    expect(posts()).toHaveLength(1);
    const post = await latest();
    expect(newsDiscordCopy(post.discordMessageId, Date.now())).toEqual({ state: "posting", interrupted: true });
    postResponse = success;
    const edit = new FormData();
    edit.set("postId", post.id);
    edit.set("title", post.title);
    edit.set("body", post.body);
    edit.set("postToDiscord", "on");
    edit.set("pingEveryone", "on");
    expect((await updateNewsPost({}, edit))?.message).toContain("#community-content");
    await updateNewsPost({}, edit);
    expect(posts()).toHaveLength(2);
    expect(posts()[1][0]).toContain(`/channels/${target}/messages`);
    expect(JSON.parse(String(posts()[1][1]?.body)).allowed_mentions).toEqual({ parse: [] });
    expect((await deleteNewsPost({}, edit))?.message).toMatch(/Discord copy with it/);
  });

  it("cleans up when an admin removes the article during delivery", async () => {
    await fixture();
    await publishWeeklyNews(signal);
    const post = await latest();
    postResponse = async () => {
      await prisma.newsPost.delete({ where: { id: post.id } });
      return success();
    };
    expect(await shareWeeklyNews(post, signal)).toBe("skipped");
    expect(fetchMock.mock.calls.at(-1)?.[1]?.method).toBe("DELETE");
  });

  it("skips stale imports and pure forfeits and covers the active completed final", async () => {
    const match = await fixture(9 * 24 * HOUR);
    const where = { id: match.id };
    expect(await publishWeeklyNews(signal)).toBe(false);
    await prisma.match.update({ where, data: { forfeit: true, completedAt: new Date(Date.now() - 2 * HOUR) } });
    expect(await publishWeeklyNews(signal)).toBe(false);
    await prisma.match.update({ where, data: { forfeit: false, phase: "FINAL", bracketSlot: "R1M1" } });
    expect(await publishWeeklyNews(signal)).toBe(false);
    await prisma.season.update({ where: { id: match.seasonId }, data: {
      status: "COMPLETE", championTeamId: match.homeTeamId,
    } });
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    expect(await publishWeeklyNews(signal)).toBe(true);
    expect((await latest()).id).toContain("weekly-FINAL-2-");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
