// The one line each side game shows under its name in the Side games bar
// (side-games-bar.tsx): where the viewer stands, and whether something is
// waiting for them. Pure, so both pages and the bar's own read agree.

import type { PickemStanding } from "./pickem";

export function pickemScoreLine({ signedIn, open, unpicked, mine }: {
  signedIn: boolean;
  /** Matches still open to call, and those the viewer hasn't. */
  open: number;
  unpicked: number;
  mine: Pick<PickemStanding, "place" | "correct" | "graded"> | null;
}): string {
  const parts = mine ? [`#${mine.place}`, `${mine.correct} of ${mine.graded} right`] : [];
  if (signedIn && unpicked > 0) parts.push(`${unpicked} to pick`);
  if (parts.length) return parts.join(" · ");
  if (signedIn && open > 0) return "All picks in";
  return open > 0 ? "Call the winners" : "No matches open";
}

export function fantasyScoreLine({ locked, entered, mine }: {
  locked: boolean;
  entered: boolean;
  mine: { rank: number; points: number } | null;
}): string {
  if (!locked) return entered ? "Your five is saved" : "Pick your five";
  return mine ? `#${mine.rank} · ${mine.points} pts` : "Standings and scores";
}
