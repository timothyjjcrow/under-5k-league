import { describe, expect, it } from "vitest";
import {
  botGameOverRefusal,
  botHoldsUnlaunchedLobby,
  botReportedMatchId,
  gameOverAsksDota,
  gameOverCheckRefusal,
  parseBotGameCheck,
  createOpen,
  DUEL_BOT_WAITING_NOTE,
  INHOUSE_SEAT_RULE_NOTE,
  inviteResultToast,
  inviteUnknownToast,
  LOBBY_CHAT_NAME_MAX,
  LOBBY_INVITES,
  LOBBY_LEFT_NOTE,
  LOBBY_OVER_NOTE,
  LOBBY_PANEL_POLL_MS,
  LOBBY_PANEL_STARTED_POLL_MS,
  LOBBY_RECOVERY_POLL_MS,
  LOBBY_SEATS,
  lobbyBusyElsewhere,
  lobbyBusyLabel,
  lobbyBusyNote,
  lobbyChatName,
  lobbyDetailsVisible,
  lobbyInviteScope,
  lobbyListVisible,
  lobbyPanelPollMs,
  lobbyPlayerRow,
  lobbySeatColumns,
  lobbySeatSummary,
  lobbyStatusLabel,
  noPopupHelp,
  lobbyPlayerViews,
  parseBotPlayers,
  parseInvitedCount,
  parseLobbyDigits,
  parseLobbyLifecycle,
  reinviteMissingOpen,
  releaseOpen,
  selfInviteOpen,
  startButtonVariant,
  startOpen,
  viewerLobbySeat,
  type DotaLobbyPlayerView,
  type DotaLobbyStatus,
  type LobbyInvite,
  type LobbyInviteScope,
  type LobbyRosterEntry,
  type LobbySeat,
} from "./dota-lobby";

describe("lobbyPanelPollMs", () => {
  // Every state the bot reports, with the panel's refresh for it.
  const cases = {
    idle: null,
    creating: LOBBY_PANEL_POLL_MS,
    ready: LOBBY_PANEL_POLL_MS,
    starting: LOBBY_PANEL_POLL_MS,
    started: LOBBY_PANEL_STARTED_POLL_MS,
    blocked: LOBBY_PANEL_POLL_MS,
    released: null,
  } satisfies Record<DotaLobbyStatus["state"], number | null>;

  it.each(Object.entries(cases))(
    "%s refreshes every %s ms once the game is over",
    (state, every) => {
      expect(lobbyPanelPollMs(state as DotaLobbyStatus["state"], false)).toBe(
        every,
      );
    },
  );

  // 2026-10-17: a captain pressed Create, and every other panel (the other
  // captain's, the admins', the players') stayed on "No bot lobby yet" until
  // the game started, so nobody else saw the seats, the invites or Start.
  it.each(["idle", "released"] as const)(
    "keeps reading a playable game with no bot lobby (%s) at the setup rate",
    (state) => {
      expect(lobbyPanelPollMs(state, true)).toBe(LOBBY_PANEL_POLL_MS);
    },
  );

  it.each(Object.entries(cases).filter(([, every]) => every !== null))(
    "reads %s at the same rate whether or not the game is playable",
    (state, every) => {
      expect(lobbyPanelPollMs(state as DotaLobbyStatus["state"], true)).toBe(
        every,
      );
    },
  );

  it("does not refresh while the first read is still out", () => {
    expect(lobbyPanelPollMs(undefined, true)).toBeNull();
    expect(lobbyPanelPollMs(undefined, false)).toBeNull();
  });

  // A panel whose first read failed (a bot restarting refuses connections
  // for half a minute) used to show the failure until someone pressed
  // "Refresh bot status".
  it("retries a failed first read at the running-game rate", () => {
    for (const playable of [true, false])
      expect(lobbyPanelPollMs(undefined, playable, false, true)).toBe(
        LOBBY_PANEL_STARTED_POLL_MS,
      );
    expect(lobbyPanelPollMs(undefined, true, true, true)).toBeNull();
    // Once the bot answered, its state decides, whatever failed before.
    expect(lobbyPanelPollMs("ready", true, false, true)).toBe(LOBBY_PANEL_POLL_MS);
    expect(lobbyPanelPollMs("released", false, false, true)).toBeNull();
  });

  // Dota showed the game over: the site marks it over and the panel has
  // nothing left to wait for, whatever the state or the game.
  it.each(Object.keys(cases))("stops reading a game Dota showed over (%s)", (state) => {
    for (const playable of [true, false])
      expect(
        lobbyPanelPollMs(state as DotaLobbyStatus["state"], playable, true),
      ).toBeNull();
  });

  // The rates Tim asked for on the box (2026-10-18): 3s while a lobby is set
  // up or awaited (every panel of a game shares one bot read), 15s through a
  // running game, fast enough to show its end and a pending release.
  it("reads setup every 3 seconds and a running game every 15", () => {
    expect(LOBBY_PANEL_POLL_MS).toBe(3_000);
    expect(LOBBY_PANEL_STARTED_POLL_MS).toBe(15_000);
    expect(LOBBY_RECOVERY_POLL_MS).toBe(15_000);
  });
});

describe("parseLobbyLifecycle", () => {
  it("keeps only a boolean true for each flag", () => {
    expect(parseLobbyLifecycle({ releasing: true, over: true })).toEqual({
      releasing: true,
      over: true,
    });
    expect(parseLobbyLifecycle({ releasing: true })).toEqual({ releasing: true });
    expect(parseLobbyLifecycle({ over: true })).toEqual({ over: true });
    expect(parseLobbyLifecycle({})).toEqual({});
  });

  it.each([false, "true", 1, null, {}, [true]])(
    "reads %j as unknown, so absent",
    (value) => {
      expect(parseLobbyLifecycle({ releasing: value, over: value })).toEqual({});
    },
  );
});

describe("parseLobbyDigits", () => {
  it("keeps Valve's digit ids", () => {
    for (const id of ["1", "30007027938516500", "9050201642", "1".repeat(20)])
      expect(parseLobbyDigits(id)).toBe(id);
  });

  it.each(["", "0", "012", "1".repeat(21), "12a", " 12", "-1", "1e5"])(
    "drops %j",
    (id) => {
      expect(parseLobbyDigits(id)).toBeUndefined();
    },
  );

  it.each([123, null, undefined, {}, ["1"]])("drops a non-string %j", (id) => {
    expect(parseLobbyDigits(id)).toBeUndefined();
  });
});

describe("the panel's lifecycle wording and controls", () => {
  it("shows the seat list while the lobby is ready and while Dota starts the game", () => {
    const shown = (Object.keys(LOBBY_STATES) as DotaLobbyStatus["state"][]).filter(
      lobbyListVisible,
    );
    expect(shown).toEqual(["ready", "starting"]);
    expect(lobbyListVisible(undefined)).toBe(false);
  });

  it("says a pending release before anything else, then a game Dota showed over", () => {
    for (const state of Object.keys(LOBBY_STATES) as DotaLobbyStatus["state"][]) {
      expect(lobbyStatusLabel({ state, releasing: true, over: true })).toBe(
        "Leaving the Dota lobby…",
      );
      expect(lobbyStatusLabel({ state, over: true })).toBe("Game over in Dota");
      expect(lobbyStatusLabel({ state })).toBe(LOBBY_STATES[state]);
    }
    expect(LOBBY_OVER_NOTE).toBe(
      "Game over in Dota — the result records itself from OpenDota.",
    );
  });

  it("offers Release while the bot holds a lobby, never twice while one is pending", () => {
    const open = (
      state: DotaLobbyStatus["state"],
      extra: { releasing?: true; canRelease?: boolean } = {},
    ) =>
      releaseOpen({
        canRelease: extra.canRelease ?? true,
        status: { state, ...(extra.releasing ? { releasing: true } : {}) },
      });
    const offered = (Object.keys(LOBBY_STATES) as DotaLobbyStatus["state"][]).filter(
      (state) => open(state),
    );
    expect(offered).toEqual(["ready", "started", "blocked"]);
    for (const state of offered) {
      expect(open(state, { releasing: true })).toBe(false);
      expect(open(state, { canRelease: false })).toBe(false);
    }
  });

  // Once Dota shows the game over the bot leaves at the postgame by itself,
  // and a release after that answers STATE ("This lobby cannot perform that
  // action"): no button for it.
  it("never offers Release once Dota showed the game over", () => {
    expect(
      releaseOpen({ canRelease: true, status: { state: "started", over: true } }),
    ).toBe(false);
    expect(releaseOpen({ canRelease: true, status: { state: "started" } })).toBe(true);
  });

  // The bot refuses Start on a lobby it is leaving (STATE), so the button
  // must not show while a release is pending.
  it("offers Start to a captain or admin on a ready lobby, never while a release is pending", () => {
    const open = (
      state: DotaLobbyStatus["state"],
      extra: { releasing?: true; canControl?: boolean } = {},
    ) =>
      startOpen({
        canControl: extra.canControl ?? true,
        status: { state, ...(extra.releasing ? { releasing: true } : {}) },
      });
    expect(
      (Object.keys(LOBBY_STATES) as DotaLobbyStatus["state"][]).filter((state) => open(state)),
    ).toEqual(["ready"]);
    expect(open("ready", { releasing: true })).toBe(false);
    expect(open("ready", { canControl: false })).toBe(false);
  });
});

// 2026-10-18 review: one bot hosts one game at a time, so on a two-game night
// game 2's panel must say the bot is game 1's and send it to the by-hand steps.
describe("the bot hosting another game", () => {
  const live = { game: "#4110", closed: false };
  const closed = { game: "#4110", closed: true };
  const view = (
    state: DotaLobbyStatus["state"],
    busyElsewhere?: { game: string | null; closed: boolean },
    canControl = true,
  ) => ({ canControl, status: { state }, ...(busyElsewhere ? { busyElsewhere } : {}) });

  it("counts only while this game's own job has no lobby", () => {
    for (const state of Object.keys(LOBBY_STATES) as DotaLobbyStatus["state"][]) {
      const busy = lobbyBusyElsewhere(view(state, live));
      expect(busy, state).toEqual(state === "idle" || state === "released" ? live : null);
    }
    expect(lobbyBusyElsewhere(view("idle"))).toBeNull();
  });

  it("names the game, or another game when it isn't this league's in-house game", () => {
    expect(lobbyBusyLabel(live)).toBe("The bot is hosting game #4110");
    expect(lobbyBusyLabel(closed)).toBe("The bot is still leaving finished game #4110");
    expect(lobbyBusyLabel({ game: null, closed: false })).toBe("The bot is hosting another game");
  });

  it("sends a game still being played to the by-hand steps, and a closed one to Create", () => {
    expect(lobbyBusyNote(live, true)).toMatch(/host this game by hand/);
    expect(lobbyBusyNote(live, false)).toMatch(/host this game by hand/);
    // The bot comes back by itself: once it leaves that game (early leave, a
    // few minutes after it starts) or at its end.
    expect(lobbyBusyNote(live, true)).toMatch(/“Create Dota lobby” comes back here/);
    expect(lobbyBusyNote(closed, true)).toMatch(/^Press “Create Dota lobby”/);
    expect(lobbyBusyNote(closed, false)).toMatch(/A captain's “Create Dota lobby”/);
  });

  it("offers Create only where it would work", () => {
    expect(createOpen(view("idle"))).toBe(true);
    expect(createOpen(view("released"))).toBe(true);
    // A game still being played keeps the bot: Create would only answer BUSY.
    expect(createOpen(view("idle", live))).toBe(false);
    // A closed game's hold: Create frees the bot from it first.
    expect(createOpen(view("idle", closed))).toBe(true);
    expect(createOpen(view("idle", undefined, false))).toBe(false);
    for (const state of ["creating", "ready", "starting", "started", "blocked"] as const)
      expect(createOpen(view(state)), state).toBe(false);
  });
});

/** Every bot state with its panel label, in the bot's order. */
const LOBBY_STATES = {
  idle: "No bot lobby yet",
  creating: "Creating lobby…",
  ready: "Lobby ready",
  starting: "Dota is starting the game…",
  started: "Game started",
  blocked: "Lobby needs attention",
  released: "Bot released",
} as const satisfies Record<DotaLobbyStatus["state"], string>;

describe("botHoldsUnlaunchedLobby", () => {
  // Every state the bot reports, each with its answer. `satisfies` makes a new
  // state a compile error here until someone decides whether it blocks
  // "Game over".
  const HOLDS = {
    idle: false,
    creating: true,
    ready: true,
    starting: true,
    started: false,
    // Also what an offline bot reports; its Release can't work then either.
    blocked: false,
    released: false,
  } as const satisfies Record<DotaLobbyStatus["state"], boolean>;

  it("blocks Game over while the bot holds a lobby it has not launched", () => {
    for (const [state, holds] of Object.entries(HOLDS)) {
      expect(
        botHoldsUnlaunchedLobby({ state: state as DotaLobbyStatus["state"] }),
        state,
      ).toBe(holds);
    }
  });

  it("lets a launched game through: the bot has already let the lobby go", () => {
    expect(
      botHoldsUnlaunchedLobby({
        state: "started",
        lobbyId: "123",
        matchId: "8123456789",
      }),
    ).toBe(false);
  });

  it("never blocks on an unknown answer (no bot, unreachable, not its game)", () => {
    expect(botHoldsUnlaunchedLobby(null)).toBe(false);
  });

  it("reads only the state, never the message", () => {
    expect(
      botHoldsUnlaunchedLobby({ state: "idle", message: "creating" }),
    ).toBe(false);
    expect(
      botHoldsUnlaunchedLobby({ state: "ready", message: "released" }),
    ).toBe(true);
  });

  // The bot is already leaving: its Start and invites refuse and the panel
  // hides Release, so a refusal naming them would point at nothing.
  it("lets a pending release through, whatever the state", () => {
    for (const state of Object.keys(HOLDS) as DotaLobbyStatus["state"][])
      expect(botHoldsUnlaunchedLobby({ state, releasing: true }), state).toBe(false);
  });
});

describe("botReportedMatchId", () => {
  it("is a started job's real match id, and nothing else", () => {
    expect(botReportedMatchId({ state: "started", matchId: "9072230724" })).toBe("9072230724");
    expect(botReportedMatchId({ state: "started", matchId: "0" })).toBeNull();
    expect(botReportedMatchId({ state: "started" })).toBeNull();
    expect(botReportedMatchId({ state: "released", matchId: "9072230724" })).toBeNull();
    expect(botReportedMatchId(null)).toBeNull();
  });
});

describe("Game over asks Dota first", () => {
  it("asks only for a game the bot launched and hasn't seen end", () => {
    expect(gameOverAsksDota({ state: "started", matchId: "9072230724" })).toBe(true);
    expect(gameOverAsksDota({ state: "started", matchId: "9072230724", left: true })).toBe(true);
    // Already over, never launched, no real match id, or no answer: no ask.
    expect(gameOverAsksDota({ state: "started", matchId: "9072230724", over: true })).toBe(false);
    for (const state of ["idle", "ready", "released", "blocked"] as const)
      expect(gameOverAsksDota({ state, matchId: "9072230724" }), state).toBe(false);
    expect(gameOverAsksDota({ state: "started", matchId: "0" })).toBe(false);
    expect(gameOverAsksDota(null)).toBe(false);
  });

  it("reads the bot's check strictly: its four answers, else unknown", () => {
    for (const check of ["over", "not-scored", "no-result", "none"])
      expect(parseBotGameCheck(check)).toBe(check);
    for (const junk of [undefined, null, "", "running", "OVER", 1, true, {}])
      expect(parseBotGameCheck(junk), String(junk)).toBe("unknown");
  });

  it("refuses only when Dota has no result yet, naming the game and the button", () => {
    expect(gameOverCheckRefusal("no-result", "1234")).toBe(
      "Dota hasn't posted a result for game #1234 yet. Press “Game over — queue again” once it has ended in Dota.",
    );
    for (const check of ["over", "not-scored", "none", "unknown"] as const)
      expect(gameOverCheckRefusal(check, "1234"), check).toBeNull();
  });
});

describe("botGameOverRefusal", () => {
  it("names the panel's two buttons only for a ready lobby, where both show", () => {
    expect(botGameOverRefusal({ state: "ready" })).toBe(
      "The lobby bot is still holding this game's Dota lobby. A captain can press “Start game with bot” or “Release bot…” in the bot panel, then mark the game over.",
    );
    // Neither button shows while the bot creates or starts the lobby.
    for (const state of ["creating", "starting"] as const)
      expect(botGameOverRefusal({ state }), state).toBe(
        "The lobby bot is still setting up or starting this game's Dota lobby. Try again in a minute.",
      );
  });

  it("refuses nothing the bot doesn't hold", () => {
    expect(botGameOverRefusal(null)).toBeNull();
    for (const state of ["idle", "started", "blocked", "released"] as const)
      expect(botGameOverRefusal({ state }), state).toBeNull();
    expect(botGameOverRefusal({ state: "ready", releasing: true })).toBeNull();
  });
});

const RADIANT_ID = "76561198000000001";
const DIRE_ID = "76561198000000002";

describe("parseBotPlayers", () => {
  const good = [
    { id: RADIANT_ID, seat: "radiant", invite: "sent" },
    { id: DIRE_ID, seat: "absent", invite: "offline" },
  ];

  it("reads the bot's list exactly as the contract shapes it", () => {
    expect(parseBotPlayers(good)).toEqual(good);
    expect(parseBotPlayers([])).toEqual([]);
    for (const seat of LOBBY_SEATS)
      for (const invite of LOBBY_INVITES)
        expect(parseBotPlayers([{ id: RADIANT_ID, seat, invite }])).toEqual([
          { id: RADIANT_ID, seat, invite },
        ]);
  });

  // Anything off-contract is unknown (no list), never "not invited".
  it.each<[string, unknown]>([
    ["missing", undefined],
    ["null", null],
    ["an object", { players: good }],
    ["a string", JSON.stringify(good)],
    ["more than twenty", Array.from({ length: 21 }, (_, i) => ({ id: `765611980000000${String(i).padStart(2, "0")}`, seat: "absent", invite: "none" }))],
    ["a null entry", [good[0], null]],
    ["an array entry", [good[0], [DIRE_ID, "absent", "none"]]],
    ["an extra key", [{ ...good[0], steamId: RADIANT_ID }]],
    ["a missing key", [{ id: RADIANT_ID, seat: "radiant" }]],
    ["a numeric id", [{ ...good[0], id: 76561198000000001 }]],
    ["a short id", [{ ...good[0], id: "7656119800000000" }]],
    ["a long id", [{ ...good[0], id: "765611980000000011" }]],
    ["a padded id", [{ ...good[0], id: ` ${RADIANT_ID}` }]],
    ["an unknown seat", [{ ...good[0], seat: "spectator" }]],
    ["an unknown invite", [{ ...good[0], invite: "blocked" }]],
    ["a repeated id", [good[0], { ...good[1], id: RADIANT_ID }]],
  ])("treats %s as unknown", (_, value) => {
    expect(parseBotPlayers(value)).toBeUndefined();
  });
});

describe("parseInvitedCount", () => {
  it("reads an integer from 0 to 20", () => {
    for (const n of [0, 1, 10, 20]) expect(parseInvitedCount(n)).toBe(n);
  });
  it.each([undefined, null, -1, 21, 1.5, "3", Number.NaN, Infinity])(
    "treats %s as unknown",
    (value) => expect(parseInvitedCount(value)).toBeUndefined(),
  );
});

describe("lobbyPlayerViews", () => {
  const roster: LobbyRosterEntry[] = [
    { name: "Rad", side: "radiant", steamId: RADIANT_ID, self: false },
    { name: "Me", side: "dire", steamId: DIRE_ID, self: true },
  ];

  it("maps each roster player onto the bot's seat, with no Steam id", () => {
    const views = lobbyPlayerViews(roster, [
      { id: DIRE_ID, seat: "unassigned", invite: "sent" },
      { id: RADIANT_ID, seat: "radiant", invite: "none" },
    ]);
    expect(views).toEqual([
      { name: "Rad", side: "radiant", seat: "radiant", invite: "none", self: false },
      { name: "Me", side: "dire", seat: "unassigned", invite: "sent", self: true },
    ]);
    expect(JSON.stringify(views)).not.toMatch(/7656119/);
  });

  it("is unknown when the bot's list isn't the roster id for id", () => {
    expect(lobbyPlayerViews(roster, undefined)).toBeUndefined();
    expect(lobbyPlayerViews([], [])).toBeUndefined();
    // Someone missing from the bot's list.
    expect(
      lobbyPlayerViews(roster, [{ id: RADIANT_ID, seat: "radiant", invite: "none" }]),
    ).toBeUndefined();
    // Someone the roster doesn't have.
    expect(
      lobbyPlayerViews(roster, [
        { id: RADIANT_ID, seat: "radiant", invite: "none" },
        { id: DIRE_ID, seat: "dire", invite: "none" },
        { id: "76561198000000003", seat: "dire", invite: "none" },
      ]),
    ).toBeUndefined();
    // The same length, one id swapped: a create-time roster after a stand-in.
    expect(
      lobbyPlayerViews(roster, [
        { id: RADIANT_ID, seat: "radiant", invite: "none" },
        { id: "76561198000000003", seat: "dire", invite: "none" },
      ]),
    ).toBeUndefined();
    // The same id twice.
    expect(
      lobbyPlayerViews(roster, [
        { id: RADIANT_ID, seat: "radiant", invite: "none" },
        { id: RADIANT_ID, seat: "dire", invite: "none" },
      ]),
    ).toBeUndefined();
  });
});

describe("lobbyInviteScope", () => {
  it("lets a captain or admin invite everyone missing, a rostered player only themselves", () => {
    const scope = (canControl: boolean, playable: boolean, rostered: boolean) =>
      lobbyInviteScope({ canControl, playable, rostered });
    expect(scope(true, true, false)).toBe("missing");
    expect(scope(true, true, true)).toBe("missing");
    expect(scope(false, true, true)).toBe("self");
    expect(scope(false, true, false)).toBeNull();
    // A game that isn't playable invites nobody.
    for (const canControl of [true, false])
      for (const rostered of [true, false])
        expect(scope(canControl, false, rostered)).toBeNull();
  });
});

describe("the invite buttons", () => {
  const STATES = [
    "idle",
    "creating",
    "ready",
    "starting",
    "started",
    "blocked",
    "released",
  ] as const satisfies readonly DotaLobbyStatus["state"][];
  const row = (seat: LobbySeat, self = false): DotaLobbyPlayerView => ({
    name: self ? "Me" : "Them",
    side: "radiant",
    seat,
    invite: "sent",
    self,
  });
  const view = (
    inviteScope: LobbyInviteScope | null,
    state: DotaLobbyStatus["state"],
    players?: DotaLobbyPlayerView[],
  ) => ({ inviteScope, status: { state }, players });

  it("offers Re-invite to captains and admins while the lobby is ready and someone is missing", () => {
    const missing = [row("radiant", true), row("absent")];
    for (const state of STATES)
      expect(reinviteMissingOpen(view("missing", state, missing)), state).toBe(
        state === "ready",
      );
    expect(reinviteMissingOpen(view("missing", "ready", [row("radiant"), row("unassigned")]))).toBe(false);
    // No list (an older bot) or another scope: no button.
    expect(reinviteMissingOpen(view("missing", "ready"))).toBe(false);
    expect(reinviteMissingOpen(view("self", "ready", missing))).toBe(false);
    expect(reinviteMissingOpen(view(null, "ready", missing))).toBe(false);
  });

  it("offers Send me an invite to a rostered player whose own row is absent", () => {
    const meMissing = [row("absent", true), row("radiant")];
    for (const state of STATES)
      expect(selfInviteOpen(view("self", state, meMissing)), state).toBe(
        state === "ready",
      );
    // Someone else missing, but not me.
    expect(selfInviteOpen(view("self", "ready", [row("unassigned", true), row("absent")]))).toBe(false);
    expect(selfInviteOpen(view("self", "ready"))).toBe(false);
    // Captains and admins get Re-invite instead.
    expect(selfInviteOpen(view("missing", "ready", meMissing))).toBe(false);
    expect(selfInviteOpen(view(null, "ready", meMissing))).toBe(false);
  });

  // The bot refuses invites into a lobby it is leaving (STATE).
  it("offers neither invite while a release is pending", () => {
    const leaving = (scope: LobbyInviteScope, players: DotaLobbyPlayerView[]) => ({
      inviteScope: scope,
      status: { state: "ready" as const, releasing: true as const },
      players,
    });
    expect(reinviteMissingOpen(leaving("missing", [row("radiant", true), row("absent")]))).toBe(false);
    expect(selfInviteOpen(leaving("self", [row("absent", true), row("radiant")]))).toBe(false);
  });
});

describe("lobbyPlayerRow", () => {
  // Every seat and invite for a Radiant player, in Dota's side names (what
  // the lobby shows). `satisfies` makes a new seat or invite a compile error
  // here until its row text is decided.
  const RADIANT_PLAYER = {
    radiant: {
      none: "On Radiant",
      sent: "On Radiant",
      offline: "On Radiant",
      failed: "On Radiant",
    },
    dire: {
      none: "On Dire: belongs on Radiant",
      sent: "On Dire: belongs on Radiant",
      offline: "On Dire: belongs on Radiant",
      failed: "On Dire: belongs on Radiant",
    },
    unassigned: {
      none: "In the lobby: needs a Radiant slot",
      sent: "In the lobby: needs a Radiant slot",
      offline: "In the lobby: needs a Radiant slot",
      failed: "In the lobby: needs a Radiant slot",
    },
    absent: {
      none: "Not invited yet",
      sent: "Invite sent",
      offline: "Invite waiting: pops up when they open Dota",
      failed: "Invite didn't send",
    },
  } as const satisfies Record<LobbySeat, Record<LobbyInvite, string>>;

  const every = (short: string) => ({
    none: short,
    sent: short,
    offline: short,
    failed: short,
  });
  const SHORT: Record<LobbySeat, Record<LobbyInvite, string>> = {
    radiant: every("Seated"),
    dire: every("Wrong side: go Radiant"),
    unassigned: every("Needs a Radiant slot"),
    absent: {
      none: "Not invited yet",
      sent: "Invite sent",
      offline: "Dota closed",
      failed: "Invite failed",
    },
  };

  it("words every seat and invite against the player's own side", () => {
    for (const [seat, invites] of Object.entries(RADIANT_PLAYER))
      for (const [invite, text] of Object.entries(invites)) {
        const result = lobbyPlayerRow({
          side: "radiant",
          seat: seat as LobbySeat,
          invite: invite as LobbyInvite,
          self: false,
        });
        // The rosters' second line: short enough for half a phone's width.
        expect(result.short.length, `${seat}/${invite}`).toBeLessThanOrEqual(22);
        expect(result, `${seat}/${invite}`).toEqual({
          text,
          short: SHORT[seat as LobbySeat][invite as LobbyInvite],
          settled: seat === "radiant",
          // The board's colour: seated, someone in the lobby who has to
          // move, an invite still out, or one that didn't send.
          tone:
            seat === "radiant"
              ? "seated"
              : seat === "absent"
                ? invite === "failed"
                  ? "failed"
                  : "waiting"
                : "move",
        });
      }
  });

  it("names the other side for a Dire player", () => {
    const dire = (seat: LobbySeat) =>
      lobbyPlayerRow({ side: "dire", seat, invite: "none", self: false });
    expect(dire("dire")).toEqual({
      text: "On Dire",
      short: "Seated",
      settled: true,
      tone: "seated",
    });
    expect(dire("radiant")).toEqual({
      text: "On Radiant: belongs on Dire",
      short: "Wrong side: go Dire",
      settled: false,
      tone: "move",
    });
    expect(dire("unassigned").text).toBe("In the lobby: needs a Dire slot");
  });

  it("speaks to the viewer on their own waiting invite", () => {
    expect(
      lobbyPlayerRow({ side: "radiant", seat: "absent", invite: "offline", self: true })
        .text,
    ).toBe("Invite waiting: pops up when you open Dota");
  });
});

describe("noPopupHelp", () => {
  it("names the button this viewer has for a new invite, or a captain", () => {
    expect(noPopupHelp("self")).toContain("then press Send me an invite");
    expect(noPopupHelp("missing")).toContain("then press Re-invite missing players");
    expect(noPopupHelp(null)).toContain("then ask a captain to re-invite you");
    for (const scope of ["self", "missing", null] as const) {
      expect(noPopupHelp(scope)).toContain("“Block party invites from non-friends”");
      expect(noPopupHelp(scope)).toContain("Play → Custom Lobbies");
    }
  });
});

describe("invite toasts", () => {
  const absent = { seat: "absent", self: false } as const;
  const seated = { seat: "radiant", self: false } as const;
  const meAbsent = { seat: "absent", self: true } as const;
  const meSeated = { seat: "unassigned", self: true } as const;

  it("counts the invites sent", () => {
    expect(
      inviteResultToast({ scope: "missing", invited: 3, players: [absent] }),
    ).toEqual({
      type: "success",
      message: "Sent 3 invites. Each player accepts theirs in Dota.",
    });
    expect(
      inviteResultToast({ scope: "missing", invited: 1, players: [absent] })
        .message,
    ).toBe("Sent 1 invite. Each player accepts theirs in Dota.");
    expect(
      inviteResultToast({ scope: "self", invited: 1, players: [meAbsent] }),
    ).toEqual({
      type: "success",
      message: "Invite sent. Accept it in Dota, then take a slot on your side.",
    });
  });

  it("says everyone is in when nothing was sent and nobody is missing", () => {
    expect(
      inviteResultToast({ scope: "missing", invited: 0, players: [seated, meSeated] }),
    ).toEqual({ type: "info", message: "Everyone is already in the lobby." });
    // Someone else missing doesn't matter to my own invite.
    expect(
      inviteResultToast({ scope: "self", invited: 0, players: [meSeated, absent] }),
    ).toEqual({ type: "info", message: "You're already in the lobby." });
  });

  it("says the invites already went out when nothing was sent but someone is missing", () => {
    for (const players of [[seated, absent], undefined]) {
      const toast = inviteResultToast({ scope: "missing", invited: 0, players });
      expect(toast.type).toBe("info");
      expect(toast.message).toMatch(/^No new invites: .*last 30 seconds/);
    }
    expect(
      inviteResultToast({ scope: "self", invited: 0, players: [meAbsent] })
        .message,
    ).toMatch(/^No new invite: you had one in the last 30 seconds/);
  });

  it("treats a lost or unreadable answer as unknown, never failed", () => {
    expect(inviteUnknownToast("missing")).toBe(
      "The invites may have gone out. Check the list before sending again.",
    );
    expect(inviteUnknownToast("self")).toBe(
      "Your invite may have gone out. Check the list before asking again.",
    );
    for (const scope of ["missing", "self"] as const)
      expect(
        inviteResultToast({ scope, invited: undefined, players: undefined }),
      ).toEqual({ type: "info", message: inviteUnknownToast(scope) });
  });
});

describe("lobbyChatName", () => {
  it("keeps the display name the site shows", () => {
    expect(lobbyChatName("Radiant Captain")).toBe("Radiant Captain");
    expect(lobbyChatName("  gone4  ")).toBe("gone4");
  });

  it("drops control and bidi characters and folds whitespace", () => {
    expect(lobbyChatName("a\u0000b\u0007c")).toBe("abc");
    expect(lobbyChatName("evil\u202eeman")).toBe("evileman");
    expect(lobbyChatName("\u2066iso\u2069 \u200fmark")).toBe("iso mark");
    expect(lobbyChatName("two\n\tlines   here")).toBe("two lines here");
    // A stripped mark between two spaces leaves one space, not two.
    expect(lobbyChatName("a \u200f b\u0000 \u202e c")).toBe("a b c");
  });

  it("caps at LOBBY_CHAT_NAME_MAX characters, never half of one", () => {
    expect(LOBBY_CHAT_NAME_MAX).toBe(32);
    expect(lobbyChatName("x".repeat(40))).toBe("x".repeat(32));
    // 31 letters, then emoji (two UTF-16 units each): the 32nd character is
    // the first emoji, whole.
    const capped = lobbyChatName(`${"y".repeat(31)}😀😀`);
    expect(Array.from(capped)).toHaveLength(32);
    expect(capped.endsWith("😀")).toBe(true);
    // A cut that lands on a space doesn't leave it dangling.
    expect(lobbyChatName(`${"z".repeat(31)} tail`)).toBe("z".repeat(31));
  });

  it("falls back to Player when nothing printable is left", () => {
    for (const name of [null, undefined, "", "   ", "\u0000\u202e"])
      expect(lobbyChatName(name)).toBe("Player");
  });
});

describe("viewerLobbySeat", () => {
  const row = (seat: LobbySeat, self: boolean) => ({ seat, self });

  it("is the viewer's own row's seat", () => {
    expect(
      viewerLobbySeat([row("radiant", false), row("unassigned", true)]),
    ).toBe("unassigned");
    expect(viewerLobbySeat([row("dire", true)])).toBe("dire");
    expect(viewerLobbySeat([row("absent", true)])).toBe("absent");
  });

  it("is null with no seat list, or for a viewer off the roster", () => {
    expect(viewerLobbySeat(undefined)).toBeNull();
    expect(viewerLobbySeat(null)).toBeNull();
    expect(viewerLobbySeat([])).toBeNull();
    expect(
      viewerLobbySeat([row("radiant", false), row("dire", false)]),
    ).toBeNull();
  });
});

describe("lobbySeatSummary", () => {
  type Row = Pick<DotaLobbyPlayerView, "side" | "seat">;
  /** Five a side, each on their own side unless `seats` says otherwise. */
  const ten = (seats: Partial<Record<number, LobbySeat>> = {}): Row[] =>
    Array.from({ length: 10 }, (_, i) => {
      const side = i < 5 ? ("radiant" as const) : ("dire" as const);
      return { side, seat: seats[i] ?? side };
    });
  const ready = { state: "ready" as const };
  const summary = (
    players: readonly Row[] | null | undefined,
    canStart: boolean,
    status: Pick<DotaLobbyStatus, "state" | "releasing"> | undefined = ready,
  ) =>
    lobbySeatSummary({ kind: "inhouse", playable: true, status, players, canStart });

  it("tells a viewer with Start that all ten are seated, and highlights it", () => {
    expect(summary(ten(), true)).toEqual({
      allSeated: true,
      start: true,
      seated: 10,
      total: 10,
      text: "All ten seated — press “Start game with bot”.",
    });
  });

  it("tells everyone else a captain starts it: no Start prompt", () => {
    expect(summary(ten(), false)).toEqual({
      allSeated: true,
      start: false,
      seated: 10,
      total: 10,
      text: "All ten seated — waiting for a captain to start the game.",
    });
  });

  it("counts only players on their own side: the wrong side, unassigned and absent are not seated", () => {
    const partial = ten({ 0: "dire", 1: "unassigned", 6: "absent", 7: "radiant" });
    expect(summary(partial, true)).toEqual({
      allSeated: false,
      start: false,
      seated: 6,
      total: 10,
      text: "6 of 10 on their side. Start works once all ten are.",
    });
    expect(summary(partial, false)).toEqual({
      allSeated: false,
      start: false,
      seated: 6,
      total: 10,
      text: "6 of 10 on their side.",
    });
    // One player on the wrong side is enough to hold the state back.
    expect(summary(ten({ 9: "radiant" }), true)?.allSeated).toBe(false);
    expect(summary(ten({ 4: "unassigned" }), true)?.start).toBe(false);
  });

  it("counts a roster that isn't ten by its own size", () => {
    expect(summary(ten().slice(3, 7), true)?.text).toBe(
      "All 4 seated — press “Start game with bot”.",
    );
  });

  it("says nothing outside a ready in-house lobby with a seat list", () => {
    for (const state of [
      "idle",
      "creating",
      "starting",
      "started",
      "blocked",
      "released",
    ] as const)
      expect(summary(ten(), true, { state }), state).toBeNull();
    // The bot refuses Start on a lobby it is leaving.
    expect(summary(ten(), true, { state: "ready", releasing: true })).toBeNull();
    // No bot answer yet.
    expect(
      lobbySeatSummary({
        kind: "inhouse",
        playable: true,
        status: undefined,
        players: ten(),
        canStart: true,
      }),
    ).toBeNull();
    // A closed game (admin recovery's panel): nobody will start it.
    expect(
      lobbySeatSummary({
        kind: "inhouse",
        playable: false,
        status: ready,
        players: ten(),
        canStart: false,
      }),
    ).toBeNull();
    // No list: unknown, never "0 of 10".
    for (const players of [undefined, null, []])
      expect(summary(players, true)).toBeNull();
    // Season lobbies stay as they were.
    expect(
      lobbySeatSummary({
        kind: "season",
        playable: true,
        status: ready,
        players: ten(),
        canStart: true,
      }),
    ).toBeNull();
  });
});

describe("INHOUSE_SEAT_RULE_NOTE", () => {
  it("says what the bot does about the wrong side and strangers, and about lobby chat", () => {
    expect(INHOUSE_SEAT_RULE_NOTE).toContain(
      "moves anyone on the wrong side, and anyone not in this game, back to unassigned",
    );
    expect(INHOUSE_SEAT_RULE_NOTE).toContain("may post in lobby chat");
  });
});

// AMENDMENT 2 (2026-10-27): the bot may leave a launched game early. A
// `left` job is a running game with the bot free: never a failed launch,
// never over by itself, never a claim to release. A job without `left` reads
// exactly as before.
describe("a running game the bot has left (left)", () => {
  it("parses left only as the boolean true on a started job", () => {
    expect(parseLobbyLifecycle({ state: "started", left: true })).toEqual({ left: true });
    expect(
      parseLobbyLifecycle({ state: "started", left: true, over: true }),
    ).toEqual({ over: true, left: true });
    for (const state of ["idle", "ready", "released", "blocked", undefined])
      expect(parseLobbyLifecycle({ state, left: true })).toEqual({});
    for (const value of ["true", 1, false, null, {}])
      expect(parseLobbyLifecycle({ state: "started", left: value })).toEqual({});
  });

  it("changes nothing for a status without left", () => {
    expect(parseLobbyLifecycle({ state: "started", releasing: true })).toEqual({
      releasing: true,
    });
    expect(lobbyStatusLabel({ state: "started" })).toBe("Game started");
    expect(lobbyPanelPollMs("started", false)).toBe(LOBBY_PANEL_STARTED_POLL_MS);
  });

  it("reads as running with the bot gone, and its later over as over", () => {
    expect(lobbyStatusLabel({ state: "started", left: true })).toBe(
      "Game running — the bot has left it",
    );
    expect(lobbyStatusLabel({ state: "started", left: true, over: true })).toBe(
      "Game over in Dota",
    );
    expect(LOBBY_LEFT_NOTE).toMatch(/free|next one/);
    // The bot still reports the game's end after leaving: keep reading.
    expect(lobbyPanelPollMs("started", false)).toBe(LOBBY_PANEL_STARTED_POLL_MS);
    expect(botHoldsUnlaunchedLobby({ state: "started", left: true })).toBe(false);
  });

  it("offers no Release for a game the bot has left", () => {
    const view = { canRelease: true };
    expect(releaseOpen({ ...view, status: { state: "started" } })).toBe(true);
    expect(releaseOpen({ ...view, status: { state: "started", left: true } })).toBe(false);
  });
});

describe("a 1v1's panel (kind duel)", () => {
  it("names a 1v1 holding the bot, open or finished", () => {
    expect(lobbyBusyLabel({ game: "a 1v1", closed: false, duel: true })).toBe(
      "The bot is hosting a 1v1",
    );
    expect(lobbyBusyLabel({ game: "a 1v1", closed: true, duel: true })).toBe(
      "The bot is still leaving a finished 1v1",
    );
    expect(lobbyBusyLabel({ game: "#1234", closed: false })).toBe(
      "The bot is hosting game #1234",
    );
  });

  it("waits for the bot instead of hosting by hand", () => {
    const busy = { game: "#1234", closed: false };
    expect(lobbyBusyNote(busy, true, "duel")).toBe(DUEL_BOT_WAITING_NOTE);
    expect(DUEL_BOT_WAITING_NOTE).toBe(
      "Waiting for the lobby bot — it makes your lobby as soon as it's free.",
    );
    // Today's 5v5 wording is unchanged, with or without the kind.
    expect(lobbyBusyNote(busy, true)).toBe(lobbyBusyNote(busy, true, "inhouse"));
    expect(lobbyBusyNote(busy, true)).toMatch(/host this game by hand/);
    // A closed game's hold is freed by Create, for a 1v1 too.
    expect(lobbyBusyNote({ ...busy, closed: true }, true, "duel")).toMatch(
      /Create Dota lobby/,
    );
  });

  const summary = (
    players: { name: string; side: "radiant" | "dire"; seat: LobbySeat }[],
    canStart = true,
  ) =>
    lobbySeatSummary({
      kind: "duel",
      playable: true,
      status: { state: "ready" },
      players,
      canStart,
    });

  it("says Both seated, highlighting Start for whoever has it", () => {
    const seated = [
      { name: "Mid A", side: "radiant" as const, seat: "radiant" as const },
      { name: "Mid B", side: "dire" as const, seat: "dire" as const },
    ];
    expect(summary(seated)).toEqual({
      allSeated: true,
      start: true,
      seated: 2,
      total: 2,
      text: "Both seated — press “Start game with bot”.",
    });
    expect(summary(seated, false)).toMatchObject({
      allSeated: true,
      start: false,
      text: "Both seated — waiting for a player to start the game.",
    });
  });

  it("names whom it still waits for", () => {
    expect(
      summary([
        { name: "Mid A", side: "radiant", seat: "radiant" },
        { name: "Mid B", side: "dire", seat: "absent" },
      ]),
    ).toEqual({
      allSeated: false,
      start: false,
      seated: 1,
      total: 2,
      text: "Waiting for Mid B to sit on their side.",
    });
    expect(
      summary([
        { name: "Mid A", side: "radiant", seat: "dire" },
        { name: "Mid B", side: "dire", seat: "unassigned" },
      ])?.text,
    ).toBe("Waiting for Mid A and Mid B to sit on their side.");
  });

  it("has no summary while the lobby isn't ready or the duel can't start", () => {
    const players = [{ name: "A", side: "radiant" as const, seat: "radiant" as const }];
    expect(
      lobbySeatSummary({ kind: "duel", playable: false, status: { state: "ready" }, players, canStart: true }),
    ).toBeNull();
    expect(
      lobbySeatSummary({ kind: "duel", playable: true, status: { state: "starting" }, players, canStart: true }),
    ).toBeNull();
  });
});

describe("the seat board", () => {
  const p = (side: "radiant" | "dire", seat: LobbySeat) => ({ side, seat });

  it("splits the list by the side each player belongs on, in roster order", () => {
    const columns = lobbySeatColumns([
      { ...p("radiant", "radiant"), name: "A" },
      { ...p("dire", "radiant"), name: "X" },
      { ...p("radiant", "absent"), name: "B" },
      { ...p("dire", "dire"), name: "Y" },
    ]);
    expect(columns.map((c) => c.side)).toEqual(["radiant", "dire"]);
    // A Dire player sitting on Radiant is still listed under Dire, unseated.
    expect(columns[0].players.map((x) => x.name)).toEqual(["A", "B"]);
    expect(columns[1].players.map((x) => x.name)).toEqual(["X", "Y"]);
    expect(columns.map((c) => c.seated)).toEqual([1, 1]);
  });

  it("keeps both columns when a side is empty", () => {
    expect(lobbySeatColumns([p("radiant", "radiant")]).map((c) => c.players.length)).toEqual([1, 0]);
  });

  it("shows the lobby's name and password only once the bot was asked for one", () => {
    expect(lobbyDetailsVisible("idle")).toBe(false);
    expect(lobbyDetailsVisible(undefined)).toBe(false);
    for (const state of ["creating", "ready", "starting", "started", "blocked", "released"] as const)
      expect(lobbyDetailsVisible(state), state).toBe(true);
  });

  it("keeps Start quiet while the seat list says someone is missing", () => {
    expect(startButtonVariant({ allSeated: false })).toBe("secondary");
    expect(startButtonVariant({ allSeated: true })).toBe("primary");
    // No seat list (an older bot, an unparsed reply): nothing says it can't.
    expect(startButtonVariant(null)).toBe("primary");
  });
});
