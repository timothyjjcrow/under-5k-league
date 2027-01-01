import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  // Staff actions ask requireStaff; here it is the same mock as requireAdmin.
  get requireStaff(): unknown { return (this as unknown as { requireAdmin: unknown }).requireAdmin; },
  requireAdmin: vi.fn(),
  getSessionUser: vi.fn(async () => null),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  getWebhookUrl: vi.fn(async () => ""),
  sendDiscordMessage: vi.fn(async () => true),
}));

import { deliverLeagueAnnouncements, enqueueLeagueAnnouncement } from "@/lib/league-announcement-outbox";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth";
import { sendDiscordMessage } from "@/lib/discord";
import {
  pauseDraftAction,
  resumeDraftAction,
  voidCurrentLotAction,
} from "@/app/actions/admin-captains-draft";
import {
  nominatePlayer,
  pauseDraft,
  placeBid,
  resumeDraft,
  voidCurrentLot,
} from "@/lib/draft-service";
import { DRAFT_STATUS, SEASON_STATUS } from "@/lib/constants";
import {
  makeCaptain,
  makePlayer,
  makeSeason,
  makeUser,
  sessionFor,
  startDraftState,
} from "./factories";

async function liveDraft() {
  const season = await makeSeason({ teamSize: 3, draftBudget: 100 });
  const capA = await makeCaptain(season.id, "Captain A", 100, 0);
  const capB = await makeCaptain(season.id, "Captain B", 100, 1);
  const star = await makePlayer(season.id, "Star", 5000);
  const spare = await makePlayer(season.id, "Spare", 3500);
  await startDraftState(season.id);
  return { season, capA, capB, star, spare };
}

const admin = () => makeUser("Draft Admin", "ADMIN").then(sessionFor);

describe("draft clock notices", () => {
  it.each(["quiet", "announce"])("supersedes a delayed pause after resume and a %s pause", async (choice) => {
    const { season } = await liveDraft();
    vi.mocked(requireAdmin).mockResolvedValue(await admin());
    const form = new FormData();
    form.set("expectedActiveSeasonId", season.id);
    const post = vi.mocked(sendDiscordMessage);
    post.mockClear();
    expect((await pauseDraftAction({}, form))?.error).toBeFalsy();
    form.set("notice", "quiet");
    expect((await resumeDraftAction({}, form))?.error).toBeFalsy();
    form.set("notice", choice);
    expect((await pauseDraftAction({}, form))?.error).toBeFalsy();
    expect(post).toHaveBeenCalledTimes(choice === "quiet" ? 1 : 2);

    // Deliver the earlier action to the queue last, after the clock is
    // PAUSED again. Queue order alone would let the original pause through.
    for (let i = post.mock.calls.length - 1; i >= 0; --i) {
      const options = post.mock.calls[i][2]!;
      await enqueueLeagueAnnouncement({
        content: i === 0 ? "old" : "current",
        dedupeKey: options.expiryGroup! + options.dedupeKey!,
      });
    }
    const send = vi.fn(async (_content: string) => true);
    await deliverLeagueAnnouncements({ send });
    expect(send.mock.calls.map(([content]) => content)).toEqual(choice === "quiet" ? [] : ["current"]);
  });
});

describe("voidCurrentLot — paused-auction recovery", () => {
  it("keeps a short pause quiet and refuses to void a different or newer lot", async () => {
    const { season, capA, star } = await liveDraft();
    const operator = await admin();
    vi.mocked(requireAdmin).mockResolvedValue(operator);
    expect((await nominatePlayer(season.id, sessionFor(capA.user), star.id, 5)).ok).toBe(true);
    const fd = new FormData();
    fd.set("expectedActiveSeasonId", season.id);
    fd.set("notice", "quiet");
    const send = vi.mocked(sendDiscordMessage);
    send.mockClear();
    expect((await pauseDraftAction({}, fd))?.message).toContain("No Discord post");
    expect((await resumeDraftAction({}, fd))?.message).toContain("No Discord post");
    expect(send).not.toHaveBeenCalled();
    expect(await prisma.adminAction.count({ where: {
      seasonId: season.id, actorId: operator.id, summary: { contains: "No Discord post requested" },
    } })).toBe(2);
    fd.delete("notice");
    expect((await pauseDraftAction({}, fd))?.message).toContain("queued without mentions");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]).toMatchObject({
      expiryGroup: `draft-live:${season.id}:`,
      dedupeKey: expect.stringContaining(`clock:PAUSED:${season.id}:`),
    });
    const paused = await prisma.draft.findUniqueOrThrow({ where: { seasonId: season.id } });
    fd.set("expectedNominee", star.id);
    fd.set("expectedDraftVersion", String(paused.updatedAt.getTime() - 1));
    fd.set("expectedLotId", paused.currentLotId ?? "");
    expect((await voidCurrentLotAction({}, fd))?.error).toMatch(/paused lot changed/i);
    fd.set("expectedDraftVersion", String(paused.updatedAt.getTime()));
    fd.set("expectedLotId", "another-lot");
    expect((await voidCurrentLotAction({}, fd))?.error).toMatch(/paused lot changed/i);
    expect(send).toHaveBeenCalledTimes(1);
    fd.set("expectedLotId", paused.currentLotId ?? "");
    expect((await voidCurrentLotAction({}, fd))?.message).toContain("Voided Star");
    expect(send).toHaveBeenCalledTimes(2);
    send.mockResolvedValueOnce(false);
    expect((await resumeDraftAction({}, fd))?.message).toContain("Discord announcement unavailable");
    expect(send.mock.calls.at(-1)?.[2]?.dedupeKey).toContain(`clock:IN_PROGRESS:${season.id}:`);
  });

  it("voids only the disputed lot, keeps the nominator's turn, and resumes on a fresh nomination clock", async () => {
    const { season, capA, capB, star, spare } = await liveDraft();
    const boss = await admin();
    const initialDraft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    // Historical bids for other players remain useful audit history; voiding
    // one disputed lot must not flatten the whole draft trail.
    await prisma.bid.create({
      data: {
        draftId: initialDraft.id,
        seasonId: season.id,
        teamId: capA.team.id,
        userId: spare.id,
        amount: 3,
      },
    });
    expect(
      (await nominatePlayer(season.id, sessionFor(capA.user), star.id, 5)).ok,
    ).toBe(true);
    expect((await placeBid(season.id, sessionFor(capB.user), 12)).ok).toBe(true);
    expect((await pauseDraft(season.id, boss)).ok).toBe(true);
    const paused = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(paused.status).toBe(DRAFT_STATUS.PAUSED);
    expect(paused.nominatedUserId).toBe(star.id);

    const res = await voidCurrentLot(season.id, boss);

    expect(res).toEqual({
      ok: true,
      player: "Star",
      nominator: "Captain A's Team",
    });
    const corrected = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(corrected).toMatchObject({
      status: DRAFT_STATUS.PAUSED,
      nominatedUserId: null,
      currentBid: 0,
      currentBidTeamId: null,
      bidEndsAt: null,
      nominationEndsAt: null,
      nominatorTeamId: capA.team.id,
      nominationIndex: paused.nominationIndex,
    });
    const remainingBids = await prisma.bid.findMany({
      where: { draftId: initialDraft.id },
      select: { userId: true, amount: true },
    });
    expect(remainingBids).toEqual([{ userId: spare.id, amount: 3 }]);
    expect(
      await prisma.teamMember.findUnique({
        where: {
          seasonId_userId: { seasonId: season.id, userId: star.id },
        },
      }),
    ).toBeNull();
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: capA.team.id } })).budget,
    ).toBe(100);
    expect(
      (await prisma.team.findUniqueOrThrow({ where: { id: capB.team.id } })).budget,
    ).toBe(100);

    expect((await resumeDraft(season.id, boss)).ok).toBe(true);
    const resumed = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(resumed.status).toBe(DRAFT_STATUS.IN_PROGRESS);
    expect(resumed.nominatorTeamId).toBe(capA.team.id);
    expect(resumed.nominatedUserId).toBeNull();
    expect(resumed.bidEndsAt).toBeNull();
    expect(resumed.nominationEndsAt?.getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses non-admin and unpaused requests without touching the live lot", async () => {
    const { season, capA, star } = await liveDraft();
    expect(
      (await nominatePlayer(season.id, sessionFor(capA.user), star.id, 5)).ok,
    ).toBe(true);
    const before = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });

    const unauthorized = await voidCurrentLot(season.id, sessionFor(capA.user));
    expect(unauthorized).toMatchObject({ ok: false });
    if (!unauthorized.ok) expect(unauthorized.error).toMatch(/admins only/i);
    const unpaused = await voidCurrentLot(season.id, await admin());
    expect(unpaused).toMatchObject({ ok: false });
    if (!unpaused.ok) expect(unpaused.error).toMatch(/pause the auction/i);

    const after = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(after).toMatchObject({
      status: DRAFT_STATUS.IN_PROGRESS,
      nominatedUserId: before.nominatedUserId,
      currentBid: before.currentBid,
      currentBidTeamId: before.currentBidTeamId,
    });
    expect(await prisma.bid.count({ where: { draftId: before.id } })).toBe(1);
  });

  it("refuses a paused auction with no live lot", async () => {
    const { season } = await liveDraft();
    const boss = await admin();
    expect((await pauseDraft(season.id, boss)).ok).toBe(true);

    const res = await voidCurrentLot(season.id, boss);

    expect(res).toMatchObject({ ok: false });
    if (!res.ok) expect(res.error).toMatch(/no live lot/i);
    expect(
      (await prisma.draft.findUniqueOrThrow({ where: { seasonId: season.id } })).status,
    ).toBe(DRAFT_STATUS.PAUSED);
  });

  it("refuses after the season leaves DRAFT and preserves the paused lot", async () => {
    const { season, capA, star } = await liveDraft();
    const boss = await admin();
    expect(
      (await nominatePlayer(season.id, sessionFor(capA.user), star.id, 5)).ok,
    ).toBe(true);
    expect((await pauseDraft(season.id, boss)).ok).toBe(true);
    await prisma.season.update({
      where: { id: season.id },
      data: { status: SEASON_STATUS.REGULAR_SEASON },
    });

    const res = await voidCurrentLot(season.id, boss);

    expect(res).toMatchObject({ ok: false });
    if (!res.ok) expect(res.error).toMatch(/not in the Draft phase/i);
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(draft).toMatchObject({
      status: DRAFT_STATUS.PAUSED,
      nominatedUserId: star.id,
      currentBid: 5,
      currentBidTeamId: capA.team.id,
    });
    expect(await prisma.bid.count({ where: { draftId: draft.id } })).toBe(1);
  });
});

describe("draft service — client state expectations", () => {
  it("accepts current turn and lot expectations", async () => {
    const { season, capA, capB, star } = await liveDraft();
    const turn = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    if (!turn.nominatorTeamId || !turn.nominationEndsAt) {
      throw new Error("expected a nomination turn");
    }

    const nomination = await nominatePlayer(
      season.id,
      sessionFor(capA.user),
      star.id,
      5,
      {
        draftVersion: turn.updatedAt.getTime(),
        nominatorTeamId: turn.nominatorTeamId,
        nominationEndsAt: turn.nominationEndsAt.getTime(),
      },
    );
    expect(nomination.ok).toBe(true);

    const lot = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    if (!lot.nominatedUserId || !lot.currentBidTeamId || !lot.bidEndsAt) {
      throw new Error("expected a live lot");
    }
    const bid = await placeBid(season.id, sessionFor(capB.user), 10, {
      draftVersion: lot.updatedAt.getTime(),
      nominatedUserId: lot.nominatedUserId,
      currentBid: lot.currentBid,
      currentBidTeamId: lot.currentBidTeamId,
      bidEndsAt: lot.bidEndsAt.getTime(),
    });
    expect(bid.ok).toBe(true);
  });

  it("rejects a nomination composed for a stale turn without opening a lot", async () => {
    const { season, capA, star } = await liveDraft();
    const oldTurn = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    if (!oldTurn.nominatorTeamId || !oldTurn.nominationEndsAt) {
      throw new Error("expected a nomination turn");
    }
    const expected = {
      draftVersion: oldTurn.updatedAt.getTime(),
      nominatorTeamId: oldTurn.nominatorTeamId,
      nominationEndsAt: oldTurn.nominationEndsAt.getTime(),
    };
    // Same team, new clock: without the expectation this captain is still
    // authorized, so the rejection specifically proves stale-turn protection.
    const newClock = new Date(oldTurn.nominationEndsAt.getTime() + 15_000);
    await prisma.draft.update({
      where: { seasonId: season.id },
      data: { nominationEndsAt: newClock },
    });

    const res = await nominatePlayer(
      season.id,
      sessionFor(capA.user),
      star.id,
      5,
      expected,
    );

    expect(res).toMatchObject({ ok: false });
    if (!res.ok) expect(res.error).toMatch(/nomination turn changed/i);
    const after = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(after).toMatchObject({
      nominatedUserId: null,
      currentBid: 0,
      currentBidTeamId: null,
    });
    expect(after.nominationEndsAt?.getTime()).toBe(newClock.getTime());
    expect(await prisma.bid.count({ where: { draftId: after.id } })).toBe(0);
  });

  it("rejects a bid composed for a stale price without overwriting the newer bid", async () => {
    const { season, capA, capB, star } = await liveDraft();
    expect(
      (await nominatePlayer(season.id, sessionFor(capA.user), star.id, 5)).ok,
    ).toBe(true);
    const oldLot = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    if (!oldLot.nominatedUserId || !oldLot.currentBidTeamId || !oldLot.bidEndsAt) {
      throw new Error("expected a live lot");
    }
    const expected = {
      draftVersion: oldLot.updatedAt.getTime(),
      nominatedUserId: oldLot.nominatedUserId,
      currentBid: oldLot.currentBid,
      currentBidTeamId: oldLot.currentBidTeamId,
      bidEndsAt: oldLot.bidEndsAt.getTime(),
    };
    expect((await placeBid(season.id, sessionFor(capB.user), 10)).ok).toBe(true);

    // Captain A is no longer the high bidder and 15 is otherwise valid; only
    // the old lot expectation should stop this delayed click.
    const stale = await placeBid(
      season.id,
      sessionFor(capA.user),
      15,
      expected,
    );

    expect(stale).toMatchObject({ ok: false });
    if (!stale.ok) expect(stale.error).toMatch(/auction lot changed/i);
    const after = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(after).toMatchObject({
      nominatedUserId: star.id,
      currentBid: 10,
      currentBidTeamId: capB.team.id,
    });
    const bids = await prisma.bid.findMany({
      where: { draftId: after.id, userId: star.id },
      orderBy: { amount: "asc" },
      select: { amount: true, teamId: true },
    });
    expect(bids).toEqual([
      { amount: 5, teamId: capA.team.id },
      { amount: 10, teamId: capB.team.id },
    ]);
  });
});

// A captain drops off (phone died, still in voice) and asks the admin to put
// up a player at a price. The room sends the admin's pick through the same
// /api/draft/nominate → nominatePlayer path a captain uses, with the same
// turn expectation, so the nomination claim re-asserts the turn it was
// composed for.
describe("nominatePlayer — admin nominating a chosen player for the team on the clock", () => {
  async function turnOf(seasonId: string) {
    const turn = await prisma.draft.findUniqueOrThrow({ where: { seasonId } });
    if (!turn.nominatorTeamId || !turn.nominationEndsAt) {
      throw new Error("expected a nomination turn");
    }
    return {
      draftVersion: turn.updatedAt.getTime(),
      nominatorTeamId: turn.nominatorTeamId,
      nominationEndsAt: turn.nominationEndsAt.getTime(),
    };
  }

  it("opens the lot for the team on the clock at the admin's chosen player and price", async () => {
    const { season, capA, spare } = await liveDraft();
    const res = await nominatePlayer(
      season.id,
      await admin(),
      spare.id, // not the top-MMR player the auto-nominate would take
      7,
      await turnOf(season.id),
    );
    expect(res.ok).toBe(true);
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(draft).toMatchObject({
      nominatedUserId: spare.id,
      currentBid: 7,
      currentBidTeamId: capA.team.id,
      nominationEndsAt: null,
    });
    const bids = await prisma.bid.findMany({ where: { draftId: draft.id } });
    expect(bids).toHaveLength(1);
    expect(bids[0]).toMatchObject({ teamId: capA.team.id, amount: 7 });
  });

  it("caps the opening bid at the nominating TEAM's max bid and says so", async () => {
    const { season, capA, star } = await liveDraft();
    // teamSize 3, $100: one seat stays reserved at $1, so $99 is the cap.
    const res = await nominatePlayer(
      season.id,
      await admin(),
      star.id,
      100,
      await turnOf(season.id),
    );
    expect(res).toMatchObject({ ok: false });
    if (!res.ok) {
      expect(res.error).toBe(`${capA.team.name} can open at $99 at most`);
    }
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(draft.nominatedUserId).toBeNull();
  });

  it("refuses when the turn moved on while the admin was choosing", async () => {
    const { season, capB, star } = await liveDraft();
    const stale = await turnOf(season.id);
    // The clock ran out and the rotation handed the turn to the next team.
    await prisma.draft.update({
      where: { seasonId: season.id },
      data: {
        nominatorTeamId: capB.team.id,
        nominationIndex: 1,
        nominationEndsAt: new Date(Date.now() + 90_000),
      },
    });
    const res = await nominatePlayer(
      season.id,
      await admin(),
      star.id,
      5,
      stale,
    );
    expect(res).toMatchObject({ ok: false });
    if (!res.ok) expect(res.error).toMatch(/nomination turn changed/i);
    const draft = await prisma.draft.findUniqueOrThrow({
      where: { seasonId: season.id },
    });
    expect(draft.nominatedUserId).toBeNull();
    expect(await prisma.bid.count({ where: { draftId: draft.id } })).toBe(0);
  });
});
