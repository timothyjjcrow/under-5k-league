// The same draw drives fixture creation, validation and the public bracket.
// Seed labels follow the interleaved standings (A1, B1, A2, B2, ...).
import { MATCH_PHASE, MATCH_STATUS } from "./constants";

export type DoubleEliminationSettings = {
  reset: boolean;
  compact: boolean;
  earlyTime: string;
  tiebreakWeek: boolean;
};

export const DEFAULT_DOUBLE_SETTINGS: DoubleEliminationSettings = {
  reset: true, compact: true, earlyTime: "16:00", tiebreakWeek: false,
};

export function validDoubleSettings(value: unknown): value is DoubleEliminationSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  return Object.keys(s).sort().join(",") === "compact,earlyTime,reset,tiebreakWeek" &&
    typeof s.reset === "boolean" && typeof s.compact === "boolean" &&
    typeof s.tiebreakWeek === "boolean" && typeof s.earlyTime === "string" &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.earlyTime);
}

type Series = { code: string; round: number; label: string; from: readonly [string, string] };
export const DOUBLE_BRACKET: readonly Series[] = [
  { code: "UQF1", round: 0, label: "Upper quarterfinal 1", from: ["A1", "B4"] },
  { code: "UQF2", round: 0, label: "Upper quarterfinal 2", from: ["A3", "B2"] },
  { code: "UQF3", round: 0, label: "Upper quarterfinal 3", from: ["A2", "B3"] },
  { code: "UQF4", round: 0, label: "Upper quarterfinal 4", from: ["A4", "B1"] },
  { code: "USF1", round: 1, label: "Upper semifinal 1", from: ["W:UQF1", "W:UQF2"] },
  { code: "USF2", round: 1, label: "Upper semifinal 2", from: ["W:UQF3", "W:UQF4"] },
  { code: "LR1", round: 1, label: "Lower round 1 · Series 1", from: ["L:UQF1", "L:UQF4"] },
  { code: "LR2", round: 1, label: "Lower round 1 · Series 2", from: ["L:UQF2", "L:UQF3"] },
  { code: "UBF", round: 2, label: "Upper final", from: ["W:USF1", "W:USF2"] },
  { code: "LR3", round: 2, label: "Lower round 2 · Series 1", from: ["L:USF2", "W:LR1"] },
  { code: "LR4", round: 2, label: "Lower round 2 · Series 2", from: ["L:USF1", "W:LR2"] },
  { code: "LR5", round: 3, label: "Lower semifinal", from: ["W:LR3", "W:LR4"] },
  { code: "LBF", round: 4, label: "Lower final", from: ["W:LR5", "L:UBF"] },
  { code: "GF", round: 5, label: "Grand final", from: ["W:UBF", "W:LBF"] },
  { code: "RESET", round: 6, label: "Grand final reset", from: ["L:GF", "W:GF"] },
];

const ROUND_NAMES = [
  "Upper quarterfinals", "Upper semifinals and lower round 1",
  "Upper final and lower round 2", "Lower semifinal", "Lower final",
  "Grand final", "Grand final reset",
];
export function doubleRoundName(round: number): string {
  return ROUND_NAMES[round] ?? "Playoffs";
}

// Keep the RnMm prefix used by round locks and corrections. The suffix
// identifies the exact route and freezes the reset rule for this draw.
const rounds = ROUND_NAMES.map((_, r) => DOUBLE_BRACKET.filter((s) => s.round === r));
function slotFor(series: Series, reset: boolean) {
  return `R${series.round}M${rounds[series.round].indexOf(series)}:${series.code}${reset ? "!" : ""}`;
}
const slots = new Map(DOUBLE_BRACKET.flatMap((s) =>
  (s.code === "RESET" ? [true] : [true, false]).map((reset) => [slotFor(s, reset), s] as const),
));
type Slot = string | null | undefined;
export const isDoubleSlot = (slot: Slot) => slots.has(slot ?? "");
export const doubleSlotCode = (slot: Slot) => slots.get(slot ?? "")?.code ?? null;
export const doubleSlotRound = (slot: Slot) => slots.get(slot ?? "")?.round ?? null;
export const doubleSlotLabel = (slot: Slot) => slots.get(slot ?? "")?.label ?? null;
export const doubleSlotReset = (slot: Slot) => isDoubleSlot(slot) && slot!.endsWith("!");

type DrawPair = { slot: string; home: string; away: string };
function drawRound(round: number, sources: Map<string, string>, reset: boolean): DrawPair[] {
  return rounds[round].map((s) => ({
    slot: slotFor(s, reset),
    home: sources.get(s.from[0])!,
    away: sources.get(s.from[1])!,
  }));
}

export function doubleEliminationOpeners(seededTeamIds: readonly string[], reset: boolean): DrawPair[] {
  if (seededTeamIds.length !== 8 || new Set(seededTeamIds).size !== 8 || seededTeamIds.some((id) => !id)) return [];
  const sources = new Map(seededTeamIds.map((id, i) =>
    [`${i % 2 === 0 ? "A" : "B"}${Math.floor(i / 2) + 1}`, id],
  ));
  return drawRound(0, sources, reset);
}

type Result = {
  bracketSlot: string | null;
  phase: string;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  winnerTeamId: string | null;
};

/** Replay the completed prefix. A partial, duplicated, mixed or stale draw
 * can never advance. The upper champion is always home in both finals. */
export function doubleEliminationRound(matches: readonly Result[]): {
  round: number;
  pairings: DrawPair[];
  championId: string | null;
} | null {
  if (!matches.length) return null;
  const reset = doubleSlotReset(matches[0].bracketSlot);
  const bySlot = new Map(matches.map((m) => [m.bracketSlot, m]));
  if (bySlot.size !== matches.length) return null;
  const sources = new Map<string, string>();
  const starters = new Set<string>();
  let seen = 0;
  for (const [round, series] of rounds.entries()) {
    for (const s of series) {
      const m = bySlot.get(slotFor(s, reset));
      const phase = round >= 5 && matches.length === seen + 1 ? MATCH_PHASE.FINAL : MATCH_PHASE.PLAYOFF;
      if (!m || m.phase !== phase || m.status !== MATCH_STATUS.COMPLETED ||
        !m.winnerTeamId || !m.homeTeamId || !m.awayTeamId || m.homeTeamId === m.awayTeamId ||
        (m.winnerTeamId !== m.homeTeamId && m.winnerTeamId !== m.awayTeamId)) return null;
      if (round === 0) {
        starters.add(m.homeTeamId);
        starters.add(m.awayTeamId);
      } else if (sources.get(s.from[0]) !== m.homeTeamId || sources.get(s.from[1]) !== m.awayTeamId) {
        return null;
      }
      seen++;
      sources.set(`W:${s.code}`, m.winnerTeamId);
      sources.set(`L:${s.code}`, m.winnerTeamId === m.homeTeamId ? m.awayTeamId : m.homeTeamId);
      if (s.code === "RESET" || (s.code === "GF" && (!reset || m.winnerTeamId === m.homeTeamId))) {
        return seen === matches.length ? { round, pairings: [], championId: m.winnerTeamId } : null;
      }
    }
    if (starters.size !== 8) return null;
    if (seen === matches.length) {
      return { round: round + 1, pairings: drawRound(round + 1, sources, reset), championId: null };
    }
  }
  return null;
}
