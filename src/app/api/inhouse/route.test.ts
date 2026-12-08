import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  getSessionUser: vi.fn(),
  clientIp: vi.fn(),
  rateLimit: vi.fn(),
  getInhouseState: vi.fn(),
  joinQueue: vi.fn(),
  leaveQueue: vi.fn(),
  acceptMatch: vi.fn(),
  declineMatch: vi.fn(),
  castVote: vi.fn(),
  makePick: vi.fn(),
  startGame: vi.fn(),
  finishGame: vi.fn(),
  giveUpOnResult: vi.fn(),
  setInhouseRoles: vi.fn(),
  recordMatch: vi.fn(),
  autoDetectResult: vi.fn(),
  cancelLobby: vi.fn(),
  voidLastResult: vi.fn(),
  removeFromQueue: vi.fn(),
  joinDuelQueue: vi.fn(),
  leaveDuelQueue: vi.fn(),
  finishDuel: vi.fn(),
  callOffDuel: vi.fn(),
  recordDuelMatch: vi.fn(),
  cancelDuel: vi.fn(),
  removeFromDuelQueue: vi.fn(),
  voidDuelResult: vi.fn(),
  pollInhouseState: vi.fn(),
  pollInhouseJoinEligibility: vi.fn(),
  holdInhouseRoomPoll: vi.fn(),
  readInhouseRoomVersion: vi.fn(),
  publishInhouseRoomChange: vi.fn(),
  inhouseRoomHoldMark: vi.fn(),
  inhouseRoomShuttingDown: vi.fn(() => false),
}));

vi.mock("next/cache", () => ({ revalidateTag: mocks.revalidateTag }));
vi.mock("@/lib/auth", () => ({ getSessionUser: mocks.getSessionUser }));
vi.mock("@/lib/rate-limit", () => ({
  clientIp: mocks.clientIp,
  rateLimit: mocks.rateLimit,
  retryAfterSeconds: (result: { retryAfterMs: number }) =>
    String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))),
}));
vi.mock("@/lib/inhouse-service", () => ({
  getInhouseState: mocks.getInhouseState,
  joinQueue: mocks.joinQueue,
  leaveQueue: mocks.leaveQueue,
  acceptMatch: mocks.acceptMatch,
  declineMatch: mocks.declineMatch,
  castVote: mocks.castVote,
  makePick: mocks.makePick,
  startGame: mocks.startGame,
  finishGame: mocks.finishGame,
  giveUpOnResult: mocks.giveUpOnResult,
  setInhouseRoles: mocks.setInhouseRoles,
  recordMatch: mocks.recordMatch,
  autoDetectResult: mocks.autoDetectResult,
  cancelLobby: mocks.cancelLobby,
  voidLastResult: mocks.voidLastResult,
  removeFromQueue: mocks.removeFromQueue,
}));
vi.mock("@/lib/inhouse-duel-service", () => ({
  joinDuelQueue: mocks.joinDuelQueue,
  leaveDuelQueue: mocks.leaveDuelQueue,
  finishDuel: mocks.finishDuel,
  callOffDuel: mocks.callOffDuel,
  recordDuelMatch: mocks.recordDuelMatch,
  cancelDuel: mocks.cancelDuel,
  removeFromDuelQueue: mocks.removeFromDuelQueue,
  voidDuelResult: mocks.voidDuelResult,
}));
vi.mock("@/lib/inhouse-join-eligibility", () => ({
  pollInhouseJoinEligibility: mocks.pollInhouseJoinEligibility,
}));
vi.mock("@/lib/inhouse-room-state", () => ({
  pollInhouseState: mocks.pollInhouseState,
  holdInhouseRoomPoll: mocks.holdInhouseRoomPoll,
}));
vi.mock("@/lib/inhouse-room-wait", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/inhouse-room-wait")>()),
  inhouseRoomShuttingDown: mocks.inhouseRoomShuttingDown,
}));
vi.mock("@/lib/inhouse-room-version", () => ({
  readInhouseRoomVersion: mocks.readInhouseRoomVersion,
  publishInhouseRoomChange: mocks.publishInhouseRoomChange,
  inhouseRoomHoldMark: mocks.inhouseRoomHoldMark,
  // The real token rule: a missing row is "none".
  inhouseRoomVersionToken: (version: string | null) => version ?? "none",
}));

import { POST } from "./route";

const user = { id: "player-1", name: "Player", role: "USER" };
const VERSION = "room-version-1";
const state = { now: 1_800_000_000_000, lobby: null, queue: [] };
const actionMocks = [
  mocks.joinQueue,
  mocks.leaveQueue,
  mocks.acceptMatch,
  mocks.declineMatch,
  mocks.castVote,
  mocks.makePick,
  mocks.startGame,
  mocks.finishGame,
  mocks.giveUpOnResult,
  mocks.setInhouseRoles,
  mocks.recordMatch,
  mocks.autoDetectResult,
  mocks.cancelLobby,
  mocks.voidLastResult,
  mocks.removeFromQueue,
  mocks.joinDuelQueue,
  mocks.leaveDuelQueue,
  mocks.finishDuel,
  mocks.callOffDuel,
  mocks.recordDuelMatch,
  mocks.cancelDuel,
  mocks.removeFromDuelQueue,
  mocks.voidDuelResult,
];

function request(body: unknown) {
  return new NextRequest("https://league.example/api/inhouse", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://league.example",
    },
    body: JSON.stringify(body),
  });
}

function rawRequest(body: string) {
  return new NextRequest("https://league.example/api/inhouse", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://league.example",
    },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Order tests below install implementations; start each test without one.
  mocks.revalidateTag.mockReset();
  mocks.getSessionUser.mockResolvedValue(user);
  mocks.clientIp.mockReturnValue("203.0.113.10");
  mocks.rateLimit.mockReturnValue({ allowed: true, retryAfterMs: 0 });
  mocks.pollInhouseState.mockResolvedValue({ state, invalidateGate: false });
  mocks.getInhouseState.mockResolvedValue(state);
  mocks.readInhouseRoomVersion.mockResolvedValue(VERSION);
  mocks.publishInhouseRoomChange.mockResolvedValue(undefined);
  mocks.inhouseRoomHoldMark.mockReturnValue(7);
  mocks.holdInhouseRoomPoll.mockResolvedValue("changed");
  for (const action of actionMocks) action.mockResolvedValue({ ok: true });
});

describe("POST /api/inhouse request boundary", () => {
  it("rejects foreign-origin mutations before session or action work", async () => {
    const req = request({ action: "join", mmr: 1000 });
    req.headers.set("origin", "https://sibling.example");

    const response = await POST(req);

    expect(response.status).toBe(403);
    expect(mocks.getSessionUser).not.toHaveBeenCalled();
    expect(mocks.joinQueue).not.toHaveBeenCalled();
  });

  it("rejects text/plain JSON before parsing", async () => {
    const req = request({ action: "join", mmr: 1000 });
    req.headers.set("content-type", "text/plain");

    const response = await POST(req);

    expect(response.status).toBe(415);
    expect(mocks.getSessionUser).not.toHaveBeenCalled();
  });

  it("keeps state public with a NAT-safe shared polling allowance", async () => {
    mocks.getSessionUser.mockResolvedValue(null);

    const response = await POST(request({ action: "state" }));

    expect(response.status).toBe(200);
    // The state, plus the version a long-poll sends back, and that this
    // request was not held.
    expect(await response.json()).toEqual({ ...state, roomVersion: VERSION, held: false });
    expect(mocks.holdInhouseRoomPoll).not.toHaveBeenCalled();
    expect(mocks.rateLimit).toHaveBeenCalledWith(
      "inhouse:state:ip:203.0.113.10",
      { limit: 1200, windowMs: 60_000 },
      expect.any(Number),
    );
    // The poll owns the signed-out rules (reads only); the route hands it
    // the session as resolved on this request and runs nothing itself.
    expect(mocks.pollInhouseState).toHaveBeenCalledWith(null, VERSION);
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
    // A poll reads the room version; it never publishes one.
    expect(mocks.readInhouseRoomVersion).toHaveBeenCalledOnce();
    expect(mocks.publishInhouseRoomChange).not.toHaveBeenCalled();
  });

  it("reads eligibility only for a requested signed-in viewer, using their session ID", async () => {
    const eligibility = { userId: user.id, checkedAt: state.now, fixedMmr: null, mmrHint: null, joinRefusal: null };
    mocks.pollInhouseJoinEligibility.mockResolvedValue(eligibility);
    const ordinary = await POST(request({ action: "state" }));
    expect(await ordinary.json()).not.toHaveProperty("eligibility");
    expect(mocks.pollInhouseJoinEligibility).not.toHaveBeenCalled();

    const explicit = await POST(request({ action: "state", checkEligibility: true, userId: "someone-else" }));
    expect(await explicit.json()).toHaveProperty("eligibility", eligibility);
    expect(mocks.pollInhouseJoinEligibility).toHaveBeenCalledExactlyOnceWith(user.id);

    mocks.getSessionUser.mockResolvedValue(null);
    const publicRoom = await POST(request({ action: "state", checkEligibility: true }));
    expect(await publicRoom.json()).not.toHaveProperty("eligibility");
    expect(mocks.pollInhouseJoinEligibility).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed JSON instead of silently running a state poll", async () => {
    const response = await POST(rawRequest("{not-json"));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/valid JSON/i);
    expect(mocks.getSessionUser).not.toHaveBeenCalled();
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
  });

  it("rejects an oversized JSON body before auth, rate-limit, or service work", async () => {
    const response = await POST(
      request({ action: "state", padding: "x".repeat(9_000) }),
    );

    expect(response.status).toBe(413);
    expect(mocks.clientIp).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.getSessionUser).not.toHaveBeenCalled();
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.pollInhouseState).not.toHaveBeenCalled();
  });

  it.each([null, [], "state", 7, true])(
    "rejects a non-object JSON body (%j)",
    async (body) => {
      const response = await POST(request(body));

      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/JSON object/i);
      expect(mocks.getInhouseState).not.toHaveBeenCalled();
    },
  );

  it.each([{}, { action: "" }, { action: "   " }, { action: 7 }])(
    "requires an explicit string action (%j)",
    async (body) => {
      const response = await POST(request(body));

      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/action is required/i);
      expect(mocks.getInhouseState).not.toHaveBeenCalled();
    },
  );

  it("rate-limits public state without running auth or resolvers", async () => {
    mocks.rateLimit.mockReturnValue({ allowed: false, retryAfterMs: 1_000 });

    const response = await POST(request({ action: "state" }));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1");
    expect(mocks.getSessionUser).not.toHaveBeenCalled();
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.pollInhouseState).not.toHaveBeenCalled();
  });

  it("requires authentication for mutations and bounds signed-out attempts by IP", async () => {
    mocks.getSessionUser.mockResolvedValue(null);

    const response = await POST(request({ action: "join", mmr: 4000 }));

    expect(response.status).toBe(401);
    expect((await response.json()).error).toMatch(/sign in/i);
    expect(mocks.rateLimit).toHaveBeenCalledWith(
      "inhouse:mutation:ip:203.0.113.10",
      { limit: 300, windowMs: 60_000 },
      expect.any(Number),
    );
    expect(mocks.joinQueue).not.toHaveBeenCalled();
  });

  it("uses an independent per-user mutation bucket and returns fresh state", async () => {
    const response = await POST(request({ action: "leave" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(state);
    expect(mocks.rateLimit).toHaveBeenCalledWith(
      `inhouse:mutation:user:${user.id}`,
      { limit: 300, windowMs: 60_000 },
      expect.any(Number),
    );
    expect(mocks.leaveQueue).toHaveBeenCalledWith(user);
    expect(mocks.getInhouseState).toHaveBeenCalledWith(user, {
      runMaintenance: false,
      syncBoard: false,
    });
    expect(mocks.revalidateTag).toHaveBeenCalledOnce();
    expect(mocks.revalidateTag).toHaveBeenCalledWith("automation-gate:v18", {
      expire: 0,
    });
  });

  it("expires the gate after a dispatched mutation returns an error", async () => {
    mocks.makePick.mockResolvedValue({ ok: false, error: "Pick expired" });

    const response = await POST(request({ action: "pick", userId: "late" }));

    expect(response.status).toBe(400);
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).toHaveBeenCalledWith("automation-gate:v18", {
      expire: 0,
    });
  });

  it("expires the gate when the post-commit state read fails", async () => {
    mocks.getInhouseState.mockRejectedValue(new Error("read failed"));

    await expect(POST(request({ action: "leave" }))).rejects.toThrow(
      "read failed",
    );
    expect(mocks.revalidateTag).toHaveBeenCalledWith("automation-gate:v18", {
      expire: 0,
    });
  });

  it("polls as the signed-in viewer and expires the gate when the poll changed it", async () => {
    mocks.pollInhouseState.mockResolvedValue({ state, invalidateGate: true });

    const response = await POST(request({ action: "state" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...state, roomVersion: VERSION, held: false });
    expect(mocks.getSessionUser).toHaveBeenCalledOnce();
    expect(mocks.pollInhouseState).toHaveBeenCalledWith(user, VERSION);
    // Maintenance is the poll's call, never the route's own.
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).toHaveBeenCalledOnce();
    expect(mocks.revalidateTag).toHaveBeenCalledWith("automation-gate:v18", {
      expire: 0,
    });
  });

  it("leaves the gate alone when a signed-in poll changed nothing it schedules on", async () => {
    const response = await POST(request({ action: "state" }));

    expect(response.status).toBe(200);
    expect(mocks.pollInhouseState).toHaveBeenCalledWith(user, VERSION);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
    expect(mocks.publishInhouseRoomChange).not.toHaveBeenCalled();
  });

  it("answers a request without `since` at once, as every poll was before", async () => {
    for (const body of [
      { action: "state" },
      { action: "state", since: 7 },
      { action: "state", since: "" },
      { action: "state", since: "x".repeat(65) },
    ]) {
      vi.clearAllMocks();
      const response = await POST(request(body));
      expect(response.status).toBe(200);
      expect(mocks.holdInhouseRoomPoll).not.toHaveBeenCalled();
      expect(mocks.getSessionUser).toHaveBeenCalledOnce();
      expect(mocks.pollInhouseState).toHaveBeenCalledOnce();
    }
  });

  it("answers at once when the client is behind the room, and says it was not held", async () => {
    const response = await POST(
      request({ action: "state", since: "an-older-version", holdMs: 25_000 }),
    );

    expect(response.status).toBe(200);
    expect(mocks.holdInhouseRoomPoll).not.toHaveBeenCalled();
    expect(mocks.pollInhouseState).toHaveBeenCalledWith(user, VERSION);
    const json = await response.json();
    expect(json.roomVersion).toBe(VERSION);
    // The client counts these to back off from a version that keeps moving
    // (inhouseUnheldStreak, inhouseLongPollGapMs).
    expect(json.held).toBe(false);
  });

  it("holds a request whose client shows the version, then authorizes and reads again", async () => {
    const order: string[] = [];
    mocks.inhouseRoomHoldMark.mockImplementation(() => {
      order.push("mark");
      return 7;
    });
    mocks.readInhouseRoomVersion
      .mockImplementationOnce(async () => {
        order.push("version");
        return VERSION;
      })
      .mockImplementationOnce(async () => {
        order.push("version again");
        return "room-version-2";
      });
    const later = { ...user, role: "ADMIN" };
    mocks.getSessionUser
      .mockImplementationOnce(async () => user)
      .mockImplementationOnce(async () => later);
    mocks.holdInhouseRoomPoll.mockImplementation(async () => {
      order.push("hold");
      return "changed";
    });
    mocks.pollInhouseState.mockImplementation(async () => {
      order.push("poll");
      return { state, invalidateGate: false };
    });

    const shownAt = Date.now() - 4_000;
    const req = request({ action: "state", since: VERSION, sinceNow: shownAt, holdMs: 10_000 });
    const response = await POST(req);

    expect(response.status).toBe(200);
    expect(order).toEqual(["mark", "version", "hold", "version again", "poll"]);
    expect(mocks.holdInhouseRoomPoll).toHaveBeenCalledWith({
      viewer: user,
      version: VERSION,
      // The shown reply's clock goes to the hold, which answers at once for
      // a room clock that ran out since (inhouseRoomWakeAt's fromMs).
      hold: { since: VERSION, holdMs: 10_000, sinceNowMs: shownAt },
      mark: 7,
      signal: req.signal,
    });
    // The poll runs as the session and on the version read AFTER the hold,
    // and the reply names that version, and that it was held.
    expect(mocks.getSessionUser).toHaveBeenCalledTimes(2);
    expect(mocks.pollInhouseState).toHaveBeenCalledWith(later, "room-version-2");
    expect(await response.json()).toEqual({ ...state, roomVersion: "room-version-2", held: true });
    // Held or not, a state request never publishes.
    expect(mocks.publishInhouseRoomChange).not.toHaveBeenCalled();
  });

  it("holds a signed-out spectator too, who still only reads", async () => {
    mocks.getSessionUser.mockResolvedValue(null);

    const response = await POST(request({ action: "state", since: VERSION }));

    expect(response.status).toBe(200);
    expect(mocks.holdInhouseRoomPoll).toHaveBeenCalledWith(
      expect.objectContaining({
        viewer: null,
        hold: { since: VERSION, holdMs: 25_000, sinceNowMs: expect.any(Number) },
      }),
    );
    expect(mocks.pollInhouseState).toHaveBeenCalledWith(null, VERSION);
    expect(mocks.publishInhouseRoomChange).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it("clamps the shown reply's clock to the last two holds, and to now", async () => {
    const at = Date.now();
    for (const [sinceNow, expected] of [
      // A clock from long ago counts from two holds back: at worst it
      // answers at once, which leaving out `since` does anyway.
      [at - 10 * 60_000, [at - 2 * 25_000, Date.now() - 2 * 25_000 + 1_000]],
      // A clock from the future (a forged one) counts from now: it can never
      // make a hold skip a clock still ahead.
      [at + 60_000, [at, Date.now() + 1_000]],
      // Missing or unreadable: now, as before.
      [undefined, [at, Date.now() + 1_000]],
      ["soon", [at, Date.now() + 1_000]],
    ] as const) {
      vi.clearAllMocks();
      mocks.holdInhouseRoomPoll.mockResolvedValue("deadline");
      await POST(request({ action: "state", since: VERSION, sinceNow }));
      const { sinceNowMs } = mocks.holdInhouseRoomPoll.mock.calls[0][0].hold;
      expect(sinceNowMs).toBeGreaterThanOrEqual(expected[0]);
      expect(sinceNowMs).toBeLessThanOrEqual(expected[1]);
    }
  });

  it("holds on a database with no version yet, under its token", async () => {
    mocks.readInhouseRoomVersion.mockResolvedValue(null);

    const response = await POST(request({ action: "state", since: "none" }));

    expect(response.status).toBe(200);
    expect(mocks.holdInhouseRoomPoll).toHaveBeenCalledOnce();
    expect((await response.json()).roomVersion).toBe("none");
  });

  it("does no poll for a client that went away during the hold", async () => {
    mocks.holdInhouseRoomPoll.mockResolvedValue("aborted");

    const response = await POST(request({ action: "state", since: VERSION }));

    expect(response.status).toBe(204);
    expect(mocks.pollInhouseState).not.toHaveBeenCalled();
    expect(mocks.readInhouseRoomVersion).toHaveBeenCalledOnce();
  });

  it("passes a failed poll through without expiring the gate itself", async () => {
    // pollInhouseState expires the gate on its own throw path once it has
    // changed something; the route never saw a result to read the flag from.
    mocks.pollInhouseState.mockRejectedValue(new Error("read failed"));

    await expect(POST(request({ action: "state" }))).rejects.toThrow(
      "read failed",
    );
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it.each([
    ["ok", () => {}, 200],
    [
      "a refusal",
      () => mocks.leaveQueue.mockResolvedValue({ ok: false, error: "no" }),
      400,
    ],
  ] as const)(
    "publishes the room change after %s, before the response and the gate",
    async (_label, arrange, status) => {
      arrange();
      const order: string[] = [];
      mocks.leaveQueue.mockImplementation(async () => {
        order.push("dispatch");
        return status === 200 ? { ok: true } : { ok: false, error: "no" };
      });
      mocks.getInhouseState.mockImplementation(async () => {
        order.push("read");
        return state;
      });
      mocks.publishInhouseRoomChange.mockImplementation(async () => {
        order.push("publish");
      });
      mocks.revalidateTag.mockImplementation(() => {
        order.push("gate");
      });

      const response = await POST(request({ action: "leave" }));

      expect(response.status).toBe(status);
      expect(order).toEqual(
        status === 200
          ? ["dispatch", "publish", "read", "publish", "gate"]
          : ["dispatch", "publish", "gate"],
      );
    },
  );

  it.each([
    ["join", mocks.joinQueue],
    ["leave", mocks.leaveQueue],
    ["accept", mocks.acceptMatch],
    ["decline", mocks.declineMatch],
    ["vote", mocks.castVote],
    ["pick", mocks.makePick],
    ["start", mocks.startGame],
    ["finish", mocks.finishGame],
    ["roles", mocks.setInhouseRoles],
    ["record", mocks.recordMatch],
    ["detect", mocks.autoDetectResult],
    ["cancel", mocks.cancelLobby],
    ["giveup", mocks.giveUpOnResult],
    ["void", mocks.voidLastResult],
    ["remove", mocks.removeFromQueue],
  ] as const)("%s: dispatch, publish, fresh read, publish, then the gate", async (action, service) => {
    const order: string[] = [];
    service.mockImplementation(async () => {
      order.push("dispatch");
      return { ok: true };
    });
    mocks.getInhouseState.mockImplementation(async () => {
      order.push("read");
      return state;
    });
    mocks.publishInhouseRoomChange.mockImplementation(async () => {
      order.push("publish");
    });
    mocks.revalidateTag.mockImplementation(() => {
      order.push("gate");
    });

    const response = await POST(request({ action, mmr: 3000, userId: "u2" }));

    expect(response.status).toBe(200);
    expect(order).toEqual(["dispatch", "publish", "read", "publish", "gate"]);
  });

  it("publishes the action's commit before the follow-up read starts", async () => {
    // The read is several round trips: a poll sent while the action was in
    // flight must find the new version during it, not after it.
    let publishedBeforeRead = 0;
    mocks.getInhouseState.mockImplementation(async () => {
      publishedBeforeRead = mocks.publishInhouseRoomChange.mock.calls.length;
      return state;
    });

    const response = await POST(request({ action: "pick", userId: "u2" }));

    expect(response.status).toBe(200);
    expect(publishedBeforeRead).toBe(1);
  });

  it("publishes again when the follow-up read throws after its heartbeat", async () => {
    mocks.getInhouseState.mockRejectedValue(new Error("read failed"));

    await expect(
      POST(request({ action: "pick", userId: "u2" })),
    ).rejects.toThrow("read failed");
    expect(mocks.publishInhouseRoomChange).toHaveBeenCalledTimes(2);
    expect(mocks.revalidateTag).toHaveBeenCalledOnce();
  });

  it("publishes the room change when an action throws", async () => {
    mocks.makePick.mockRejectedValue(new Error("boom"));

    await expect(
      POST(request({ action: "pick", userId: "u2" })),
    ).rejects.toThrow("boom");
    expect(mocks.publishInhouseRoomChange).toHaveBeenCalledOnce();
    expect(mocks.revalidateTag).toHaveBeenCalledOnce();
  });

  it.each([
    ["signed out", () => mocks.getSessionUser.mockResolvedValue(null), { action: "join" }],
    ["unknown", () => {}, { action: "launch-missiles" }],
    [
      "rate-limited",
      () => mocks.rateLimit.mockReturnValue({ allowed: false, retryAfterMs: 1_000 }),
      { action: "leave" },
    ],
  ] as const)("publishes nothing for an action never dispatched (%s)", async (_l, arrange, body) => {
    arrange();
    await POST(request(body));
    expect(mocks.publishInhouseRoomChange).not.toHaveBeenCalled();
  });

  it("returns 429 before dispatching a rate-limited mutation", async () => {
    mocks.rateLimit.mockReturnValue({ allowed: false, retryAfterMs: 1_000 });

    const response = await POST(request({ action: "leave" }));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1");
    expect(mocks.rateLimit).toHaveBeenCalledWith(
      `inhouse:mutation:user:${user.id}`,
      expect.objectContaining({ limit: 300 }),
      expect.any(Number),
    );
    expect(mocks.leaveQueue).not.toHaveBeenCalled();
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it("cancels with the viewer alone, ignoring a stale force flag", async () => {
    // The forced cancel existed only for live games with Cred staked on them.
    // Betting is gone, so an old tab's `force` must not reach the service.
    await POST(request({ action: "cancel", force: true }));

    expect(mocks.cancelLobby).toHaveBeenCalledOnce();
    expect(mocks.cancelLobby).toHaveBeenCalledWith(user, null);
  });

  it("hands each lobby action the game the room showed", async () => {
    // Two games can be live: the click is judged against the lobby it was on.
    await POST(request({ action: "cancel", lobbyId: "lobby-2" }));
    await POST(request({ action: "accept", lobbyId: "lobby-2" }));
    await POST(request({ action: "pick", userId: "u9", lobbyId: "lobby-2" }));
    // Only a string names a game.
    await POST(request({ action: "decline", lobbyId: { id: "lobby-2" } }));

    expect(mocks.cancelLobby).toHaveBeenCalledWith(user, "lobby-2");
    expect(mocks.acceptMatch).toHaveBeenCalledWith(user, "lobby-2");
    expect(mocks.makePick).toHaveBeenCalledWith(user, "u9", "lobby-2");
    expect(mocks.declineMatch).toHaveBeenCalledWith(user, null);
  });

  it("marks the game the room showed over, queueing the presser only on a literal true", async () => {
    await POST(request({ action: "finish", lobbyId: "lobby-2", requeue: true }));
    await POST(request({ action: "finish", lobbyId: "lobby-1", requeue: "yes" }));

    expect(mocks.finishGame).toHaveBeenNthCalledWith(1, user, "lobby-2", {
      requeue: true,
    });
    expect(mocks.finishGame).toHaveBeenNthCalledWith(2, user, "lobby-1", {
      requeue: false,
    });
  });

  it("gives up on a result only through its own action, naming the game", async () => {
    await POST(request({ action: "giveup", lobbyId: "lobby-3" }));
    await POST(request({ action: "cancel", lobbyId: "lobby-3" }));

    expect(mocks.giveUpOnResult).toHaveBeenCalledOnce();
    expect(mocks.giveUpOnResult).toHaveBeenCalledWith(user, "lobby-3");
    expect(mocks.cancelLobby).toHaveBeenCalledWith(user, "lobby-3");
  });

  it("removes a queued player only through its own action, naming them", async () => {
    // The service decides who may (admins) and whether they're still queued;
    // the route hands it the named player, and a missing name as "".
    await POST(request({ action: "remove", userId: "player-9" }));
    await POST(request({ action: "remove" }));

    expect(mocks.removeFromQueue).toHaveBeenNthCalledWith(1, user, "player-9");
    expect(mocks.removeFromQueue).toHaveBeenNthCalledWith(2, user, "");
    expect(mocks.leaveQueue).not.toHaveBeenCalled();
  });

  it("hands the raw role choice to the service, on its own and with a join", async () => {
    // The service validates strictly; the route never reshapes what was sent.
    await POST(request({ action: "roles", roles: ["2", "3"] }));
    await POST(request({ action: "join", mmr: 3000, roles: ["5"] }));
    await POST(request({ action: "join", mmr: 3000 }));

    expect(mocks.setInhouseRoles).toHaveBeenCalledWith(user, ["2", "3"]);
    expect(mocks.joinQueue).toHaveBeenNthCalledWith(1, user, 3000, ["5"]);
    expect(mocks.joinQueue).toHaveBeenNthCalledWith(2, user, 3000, undefined);
  });

  it("hands each 1v1 action its own service, naming the duel the room showed", async () => {
    await POST(request({ action: "duelJoin" }));
    await POST(request({ action: "duelLeave" }));
    await POST(request({ action: "duelOver", duelId: "duel-1" }));
    await POST(request({ action: "duelCallOff", duelId: "duel-1" }));
    await POST(request({ action: "duelRecord", duelId: "duel-1", matchId: "8100000001" }));
    await POST(request({ action: "duelCancel", duelId: "duel-2" }));
    await POST(request({ action: "duelRemove", userId: "player-9" }));
    await POST(request({ action: "duelVoid", duelId: "duel-3" }));
    // Only a string names a duel.
    await POST(request({ action: "duelCallOff", duelId: { id: "duel-1" } }));

    expect(mocks.joinDuelQueue).toHaveBeenCalledWith(user);
    expect(mocks.leaveDuelQueue).toHaveBeenCalledWith(user);
    expect(mocks.finishDuel).toHaveBeenCalledWith(user, "duel-1");
    expect(mocks.callOffDuel).toHaveBeenNthCalledWith(1, user, "duel-1");
    expect(mocks.callOffDuel).toHaveBeenNthCalledWith(2, user, "");
    expect(mocks.recordDuelMatch).toHaveBeenCalledWith(user, "8100000001", "duel-1");
    expect(mocks.cancelDuel).toHaveBeenCalledWith(user, "duel-2");
    expect(mocks.removeFromDuelQueue).toHaveBeenCalledWith(user, "player-9");
    expect(mocks.voidDuelResult).toHaveBeenCalledWith(user, "duel-3");
    // None of them reaches a 5v5 service.
    expect(mocks.joinQueue).not.toHaveBeenCalled();
    expect(mocks.leaveQueue).not.toHaveBeenCalled();
    expect(mocks.removeFromQueue).not.toHaveBeenCalled();
    expect(mocks.cancelLobby).not.toHaveBeenCalled();
  });

  it("answers a 1v1 refusal with its words, after publishing, and expires the gate", async () => {
    mocks.callOffDuel.mockResolvedValue({ ok: false, error: "That 1v1 already started" });

    const response = await POST(request({ action: "duelCallOff", duelId: "duel-1" }));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("That 1v1 already started");
    expect(mocks.publishInhouseRoomChange).toHaveBeenCalled();
    expect(mocks.revalidateTag).toHaveBeenCalled();
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
  });

  it("refuses the retired bet action as unknown", async () => {
    const response = await POST(request({ action: "bet", stake: 20 }));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/unknown action/i);
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
  });

  it("rejects an unknown explicit action without reading fresh state", async () => {
    const response = await POST(request({ action: "launch-missiles" }));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/unknown action/i);
    expect(mocks.getInhouseState).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });
});

describe("a stopping process", () => {
  beforeEach(() => {
    mocks.getSessionUser.mockResolvedValue(user);
    mocks.clientIp.mockReturnValue("203.0.113.9");
    mocks.rateLimit.mockReturnValue({ allowed: true, retryAfterMs: 0 });
    mocks.inhouseRoomHoldMark.mockReturnValue(0);
    mocks.readInhouseRoomVersion.mockResolvedValue(VERSION);
    mocks.pollInhouseState.mockResolvedValue({ state, invalidateGate: false });
    mocks.holdInhouseRoomPoll.mockReset();
  });

  // SIGTERM answers every hold at once, but Caddy keeps sending a slot it
  // still routes to new requests on open connections: those must read as
  // unheld, or every tab re-polls once a second until the slot exits.
  it("answers a current `since` at once and says it was not held", async () => {
    mocks.inhouseRoomShuttingDown.mockReturnValue(true);
    try {
      const response = await POST(request({ action: "state", since: VERSION, holdMs: 25_000 }));
      expect(response.status).toBe(200);
      expect(mocks.holdInhouseRoomPoll).not.toHaveBeenCalled();
      expect((await response.json()).held).toBe(false);
    } finally {
      mocks.inhouseRoomShuttingDown.mockReturnValue(false);
    }
  });
});
