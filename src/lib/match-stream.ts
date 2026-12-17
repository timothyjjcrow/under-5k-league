import type { Prisma } from "@prisma/client";
import { matchResultsOpen } from "./league-lifecycle";

export type StreamMatch = {
  id: string;
  home: string;
  away: string;
  homeScore: number;
  awayScore: number;
  bestOf: number;
};

export const STREAM_KINDS = ["spectator", "pov", "commentary"] as const;
export type StreamKind = (typeof STREAM_KINDS)[number];

// Only these perspectives can be shown publicly. A selection made before
// labels existed is treated as the default, just like a new selection.
export function readStreamKind(value: unknown): StreamKind | undefined {
  return STREAM_KINDS.find((kind) => kind === value);
}

export function streamKindLabel(kind?: StreamKind): string {
  return kind === "pov" ? "Player POV" : kind === "commentary" ? "Commentary" : "Spectator";
}

export type MatchStream = { userId?: string; avatarUrl?: string | null; login: string; name: string; match: StreamMatch; kind?: StreamKind };
// Only match streams can supply a fixture, score, perspective or OBS overlay.
export type PlayerStream = { login: string; name: string; userId: string; avatarUrl: string | null };
export type MatchStreams = {
  streams: MatchStream[];
  players: PlayerStream[];
  mine: {
    login: string;
    matchId: string | null;
    shareDota?: boolean;
    kind?: StreamKind;
    state: "idle" | "waiting" | "category" | "live";
  } | null;
  choices: (StreamMatch & { plannedKind?: StreamKind })[];
  discord: boolean;
};

export const streamWindowSelect = {
  id: true, phase: true, status: true, forfeit: true, scheduledAt: true,
  season: { select: { isActive: true, status: true } },
} satisfies Prisma.MatchSelect;

type WindowFixture = Prisma.MatchGetPayload<{ select: typeof streamWindowSelect }>;

export const streamMatchSelect = {
  ...streamWindowSelect,
  bestOf: true, homeScore: true, awayScore: true,
  homeTeam: { select: { name: true } },
  awayTeam: { select: { name: true } },
} satisfies Prisma.MatchSelect;

type Fixture = Prisma.MatchGetPayload<{ select: typeof streamMatchSelect }>;

// An early setup is useful. A game still awaiting a result days later must
// never advertise a subsequent, unrelated stream by the same player.
export const STREAM_EARLY_MS = 60 * 60_000;
export const STREAM_NIGHT_MS = 8 * 60 * 60_000;
export const STREAM_RECONNECT_MS = 5 * 60_000;

// EventSub wakes the worker at the start of a broadcast. Keep a short
// reconnect window for transient omissions from Get Streams, without
// continuously polling everyone who has turned on player streams.
export function streamMonitorWhere(nowMs: number, discord: boolean): Prisma.StreamChannelWhereInput {
  const recent = new Date(nowMs - STREAM_RECONNECT_MS);
  return {
    OR: [
      { matchId: { not: null } },
      {
        OR: [{ shareDota: true }, ...(discord ? [{ announce: true }] : [])],
        streams: { some: { OR: [{ endedAt: null }, { endedAt: { gt: recent } }] } },
      },
    ],
  };
}

export function streamIsFresh(verifiedAt: Date | null, nowMs: number): boolean {
  return !!verifiedAt && verifiedAt.getTime() > nowMs - STREAM_RECONNECT_MS;
}

function inStreamWindow(match: WindowFixture, nowMs: number) {
  return !!match.scheduledAt && match.season.isActive && matchResultsOpen(match.season.status, match.phase) &&
    !match.forfeit && match.status !== "COMPLETED" &&
    match.scheduledAt.getTime() <= nowMs + STREAM_EARLY_MS &&
    match.scheduledAt.getTime() > nowMs - STREAM_NIGHT_MS;
}

function toStreamMatch(match: Fixture): StreamMatch {
  return {
    id: match.id, home: match.homeTeam.name, away: match.awayTeam.name,
    homeScore: match.homeScore, awayScore: match.awayScore, bestOf: match.bestOf,
  };
}

export function streamMatch(match: Fixture, nowMs: number): StreamMatch | null {
  return inStreamWindow(match, nowMs) ? toStreamMatch(match) : null;
}

type Selection<T extends WindowFixture> = {
  match: T | null;
  matchSelectedAt: Date | null;
  // The owner and OBS read the latest stream. Discord already knows
  // which broadcast its event belongs to and evaluates that row instead.
  streams?: { endedAt: Date | null }[];
};

// OBS can prepare a selected game before public live verification. Share
// all the selection rules without fetching team names or scores per poll.
export function selectedStreamFixture<T extends WindowFixture>(row: Selection<T>, nowMs: number): T | null {
  if (!row.match?.scheduledAt || !row.matchSelectedAt ||
    row.matchSelectedAt.getTime() < row.match.scheduledAt.getTime() - STREAM_EARLY_MS
  ) return null;
  const end = row.streams?.[0]?.endedAt;
  if (end && end >= row.matchSelectedAt && end.getTime() <= nowMs - STREAM_RECONNECT_MS) return null;
  return inStreamWindow(row.match, nowMs) ? row.match : null;
}

export function activeStreamMatch(row: Selection<Fixture>, nowMs: number): StreamMatch | null {
  const match = selectedStreamFixture(row, nowMs);
  return match && toStreamMatch(match);
}
