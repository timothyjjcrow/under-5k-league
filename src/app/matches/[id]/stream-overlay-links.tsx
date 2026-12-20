"use client";

import { useState } from "react";
import Link from "@/components/app-link";
import { OverlaySource } from "@/components/overlay-source";
import { TeamCrest, buttonClasses, textLink } from "@/components/ui";
import type { CornerFeed, OverlayWidget } from "@/lib/stream-overlay-page";

type Team = { id: string; name: string; logoUrl: string | null };

const sources = [
  { title: "Corners", widgets: ["corner", "mini", "strip", "seal", "bug"] },
  { title: "Full screen", widgets: ["starting", "recap", "break", "ending"] },
  { title: "Caster desk", widgets: ["matchup", "players", "both"] },
] as const;

const descriptions: Record<OverlayWidget, string> = {
  hud: "Keep the game full size. Place crests and series wins outside the hero bar or below the kills. Try a capture in Preview to check the fit.",
  frame: "Inset the game to keep the score and rotating cards outside the picture. On a 1080p canvas, use 1776 × 999 at X 72, Y 0.",
  corner: "Rotate through players, picks, teams and season facts with optional quiet intervals.",
  mini: "Two crests, win markers and the series score in a movable pair.",
  seal: "A softly lit league emblem for a small space.",
  strip: "A rotating player nameplate with season KDA. Place it in a free corner.",
  bug: "An animated league mark for any stream. Click to keep just the emblem.",
  starting: "Counts down to the scheduled start in the final hour.",
  break: "A return timer over rotating lineups, player comparisons and league facts.",
  recap: "Open on the last imported game's result, K/D/A and MVP, then compare heroes and lineup leaders.",
  ending: "Thanks your viewers and shows the result when the series is final.",
  matchup: "Series score, records, recent form and head-to-head notes.",
  players: "Player cards with ranks, performance and most-played heroes.",
  both: "The matchup bar and rotating player cards in one source.",
};

const selectStyle =
  "mt-1.5 block h-10 w-full min-w-0 rounded-md border border-line bg-surface px-2 text-sm font-medium text-fg";

function Side({ team, radiant }: { team: Team; radiant?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-2 text-center sm:flex-row sm:text-left">
      <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={52} />
      <div className="min-w-0 max-w-full">
        <div className={`text-xs font-bold tracking-[.16em] uppercase ${radiant ? "text-emerald-300" : "text-orange-300"}`}>
          {radiant ? "Radiant" : "Dire"}
        </div>
        <div className="mt-1 font-display text-lg leading-tight font-semibold text-white [overflow-wrap:anywhere] sm:text-2xl">
          {team.name}
        </div>
      </div>
    </div>
  );
}

/** Configure public, read-only links. Settings belong to the copied source. */
export function StreamOverlayLinks({
  matchId, home, away, setupHref,
}: { matchId: string; home: Team; away: Team; setupHref: string | null }) {
  const [swap, setSwap] = useState(false);
  const [wings, setWings] = useState(true);
  const [minutes, setMinutes] = useState(5);
  const [seconds, setSeconds] = useState(0);
  const [side, setSide] = useState<"home" | "away" | "both">("both");
  const [notes, setNotes] = useState(true);
  const [feed, setFeed] = useState<CornerFeed>("auto");
  const [rest, setRest] = useState(0);
  const settings = { radiant: swap ? "away" : "home", wings, minutes, seconds, side, notes, feed, rest } as const;

  return (
    <details
      id="match-overlay"
      className="group scroll-mt-24 rounded-[var(--radius)] border border-line bg-surface-2/30"
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-[var(--radius)] px-4 py-3 text-sm font-semibold transition-colors hover:bg-surface-2/50 focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <span>
          Stream overlays for OBS
          <span className="mt-1 block text-xs font-normal leading-relaxed text-muted">
            Game scoreboard, animated breaks and Twitch graphics
          </span>
        </span>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="space-y-5 border-t border-line px-4 py-5 text-sm text-muted sm:px-6">
        {setupHref && (
          <p className="rounded-lg border border-line-soft bg-surface/60 px-3 pb-3">
            <Link href={setupHref} className={textLink("inline-flex min-h-11 items-center font-semibold")}>
              Permanent OBS overlay
            </Link>
            <span className="block">Set up one private link that follows your match selection and supports a broadcast delay.</span>
          </p>
        )}
        <p>
          Set the sides, copy a public link and add it as a <strong className="text-fg">Browser</strong> source
          in OBS at the size shown. Scores update when a game is recorded. These links have no broadcast delay.{" "}
          <Link href="/overlay" className={textLink()}>Get graphics without a match</Link>
        </p>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg border border-line bg-cover bg-center px-2 py-5 sm:gap-6 sm:px-6"
          style={{ backgroundImage: 'linear-gradient(90deg, #062024f7, #08111bad, #31191af7), url("/brand/league-valley-small.webp")' }}>
          <Side team={swap ? away : home} radiant />
          <button type="button" aria-label="Swap Radiant and Dire" className={buttonClasses("secondary", "sm")}
            onClick={() => setSwap(!swap)}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 8h17l-5-5m6 13H4l5 5" />
            </svg>
            <span className="hidden sm:inline">Swap sides</span>
          </button>
          <div className="min-w-0 sm:justify-self-end"><Side team={swap ? home : away} /></div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <label className="min-w-0 text-xs">Scoreboard position
            <select className={selectStyle} value={wings ? "wings" : "center"} onChange={(e) => setWings(e.target.value === "wings")}>
              <option value="center">Below kills</option>
              <option value="wings">Outside hero bar</option>
            </select>
          </label>
          <label className="min-w-0 text-xs">Break timer
            <select className={selectStyle} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {[0, 1, 2, 3, 5, 10, 15, 20, 30].map((n) =>
                <option key={n} value={n}>{n ? `${n} min` : "Off"}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-xs">Scene and card rotation
            <select className={selectStyle} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              <option value={0}>Default</option>
              {[5, 6, 9, 12, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n} seconds</option>)}
            </select>
          </label>
          <label className="min-w-0 text-xs">Player cards and strip
            <select className={selectStyle} value={side} onChange={(e) => setSide(e.target.value as typeof side)}>
              <option value="both">Both teams</option>
              <option value="home">{home.name}</option>
              <option value="away">{away.name}</option>
            </select>
          </label>
          <label className="min-w-0 text-xs">Corner and frame content
            <select className={selectStyle} value={feed} onChange={(e) => setFeed(e.target.value as CornerFeed)}>
              <option value="auto">Mixed rotation</option>
              <option value="players">Players and hero picks</option>
              <option value="teams">Teams and form</option>
              <option value="league">League facts</option>
            </select>
          </label>
          <label className="min-w-0 text-xs">Hide between corner cards
            <select className={selectStyle} value={rest} onChange={(e) => setRest(Number(e.target.value))}>
              <option value="0">Always visible</option>
              {[15, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n} seconds</option>)}
            </select>
          </label>
        </div>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-4 accent-accent" checked={notes}
            onChange={(event) => setNotes(event.target.checked)} />
          Show matchup ticker
        </label>
        <section className="rounded-lg border border-line bg-surface/70 p-4">
          <h3 className="font-display text-lg font-semibold tracking-wide text-accent uppercase">Choose one game layout</h3>
          <ul className="grid gap-x-6 md:grid-cols-2">
            {(["frame", "hud"] as const).map((widget) => (
              <OverlaySource key={widget} matchId={matchId} widget={widget}
                description={descriptions[widget]} settings={settings} />
            ))}
          </ul>
          <details className="mt-1 border-t border-line pt-3 text-xs">
            <summary className="cursor-pointer font-semibold text-fg">Game frame setup and capture sizes</summary>
            <p className="mt-3 leading-relaxed">
              Fit the Browser source to the full canvas. In OBS, open Edit Transform on the 16∶9 game capture,
              set alignment to top left, remove any crop, then enter the size and position for your canvas.
              The frame includes its own scoreboard and corner rotation.
            </p>
            <table className="mt-2 w-full text-left tabular-nums">
              <thead><tr><th>Canvas</th><th>Game size</th><th>X</th><th>Y</th></tr></thead>
              <tbody>
                {[1280, 1920, 2560, 3840].map((width) => (
                  <tr key={width} className="border-t border-line">
                    <td className="py-1">{width} × {width * 9 / 16}</td>
                    <td>{width * 37 / 40} × {width * 9 * 37 / 640}</td>
                    <td>{width * 3 / 80}</td><td>0</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>
        <p className="text-xs leading-relaxed">
          Use Preview to check either layout with a screenshot that stays on your device. At full size,
          check the minimap, net worth, fight recap and spectator controls. Moving health bars can
          pass under the scoreboard or a corner graphic. Use Game frame to keep them clear.
        </p>
        <div className="grid gap-5 md:grid-cols-3">
          {sources.map(({ title, widgets }) => (
            <div key={title} className="flex min-w-0 flex-col">
              <h3 className="font-display text-lg font-semibold tracking-wide text-accent uppercase">{title}</h3>
              <ul className="mt-1 grid divide-y divide-line border-y border-line">
                {widgets.map((widget) => (
                  <OverlaySource key={widget} matchId={matchId} widget={widget}
                    description={descriptions[widget]} settings={settings} />
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="space-y-1.5 text-xs leading-relaxed">
          <p className="text-sm font-semibold text-fg">In OBS, right-click a source and choose Interact</p>
          <p><strong className="text-fg">S</strong> swaps the scoreboard or full-screen sides. You can also click a scoreboard crest. Reloading restores the copied settings.</p>
          <p><strong className="text-fg">H</strong> hides or restores a corner graphic or the full-size game scoreboard immediately.</p>
          <p><strong className="text-fg">← / →</strong> step through scenes or players. <strong className="text-fg">Space</strong> holds or resumes rotation. Click a lineup name to compare players, then use <strong className="text-fg">↑ / ↓</strong> to step through pairs.</p>
          <p><strong className="text-fg">R</strong> restarts the break. <strong className="text-fg">+ / −</strong> change the timer by a minute. The timer restarts each time the break goes on air.</p>
        </div>
      </div>
    </details>
  );
}
