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

export type MatchStream = { login: string; name: string; match: StreamMatch; kind?: StreamKind };
export type MatchStreams = {
  streams: MatchStream[];
  mine: {
    login: string;
    matchId: string | null;
    kind?: StreamKind;
    state: "idle" | "waiting" | "category" | "live";
  } | null;
  choices: StreamMatch[];
  discord: boolean;
};

export const streamMatchSelect = {
  id: true, phase: true, status: true, forfeit: true, scheduledAt: true,
  bestOf: true, homeScore: true, awayScore: true,
  homeTeam: { select: { name: true } },
  awayTeam: { select: { name: true } },
  season: { select: { isActive: true, status: true } },
} satisfies Prisma.MatchSelect;

type Fixture = Prisma.MatchGetPayload<{ select: typeof streamMatchSelect }>;

// An early setup is useful. A game still awaiting a result days later must
// never advertise a subsequent, unrelated stream by the same player.
export const STREAM_EARLY_MS = 60 * 60_000;
export const STREAM_NIGHT_MS = 8 * 60 * 60_000;
export const STREAM_RECONNECT_MS = 5 * 60_000;

export function streamIsFresh(verifiedAt: Date | null, nowMs: number): boolean {
  return !!verifiedAt && verifiedAt.getTime() > nowMs - STREAM_RECONNECT_MS;
}

export function streamMatch(match: Fixture, nowMs: number): StreamMatch | null {
  if (
    !match.season.isActive || !matchResultsOpen(match.season.status, match.phase) ||
    match.forfeit || match.status === "COMPLETED" || !match.scheduledAt ||
    match.scheduledAt.getTime() > nowMs + STREAM_EARLY_MS ||
    match.scheduledAt.getTime() <= nowMs - STREAM_NIGHT_MS
  ) return null;
  return {
    id: match.id, home: match.homeTeam.name, away: match.awayTeam.name,
    homeScore: match.homeScore, awayScore: match.awayScore, bestOf: match.bestOf,
  };
}

export function activeStreamMatch(
  row: { match: Fixture | null; matchSelectedAt: Date | null },
  nowMs: number,
): StreamMatch | null {
  if (!row.match || !row.matchSelectedAt || !row.match.scheduledAt ||
    row.matchSelectedAt.getTime() < row.match.scheduledAt.getTime() - STREAM_EARLY_MS
  ) return null;
  return streamMatch(row.match, nowMs);
}
