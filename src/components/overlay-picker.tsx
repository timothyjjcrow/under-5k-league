"use client";

import { useState } from "react";
import Link from "@/components/app-link";
import { TeamCrest } from "@/components/ui";
import { useInteractive } from "@/components/use-interactive";
import { OverlaySource, scenes, type SourceOptions } from "./overlay-source";
import { OVERLAY_WIDGETS, type CornerFeed, type OverlayWidget } from "@/lib/stream-overlay-page";
import type { OverlayFixture } from "@/lib/overlay-fixtures";
import styles from "./overlay-picker.module.css";

type Match = Pick<OverlayFixture, "id" | "home" | "away">;
type Team = Match["home"];
type Group = { name: string; path: string; widgets: OverlayWidget[] };
const groups: Group[] = [
  { name: "In game", path: "M3 5h18v12H3z M8 21h8 M12 17v4 M6 8h3 M15 8h3", widgets: ["hud", "frame"] },
  { name: "Breaks", path: "M3 4h18v16H3z M10 9v6 M14 9v6", widgets: ["break", "starting", "recap", "ending"] },
  { name: "Corners", path: "M3 5h18v14H3z M12 12h6v4h-6z", widgets: ["corner", "mini", "strip", "seal", "bug"] },
  { name: "Team stats", path: "M3 5h18v5H3z M3 14h8v5H3z M15 15h6 M15 18h4", widgets: ["matchup", "players", "both"] },
];
const general: Group[] = [
  { ...groups[1], name: "Full screen", widgets: ["starting", "break", "ending"] },
  { ...groups[2], name: "Corner logos", widgets: ["seal", "bug"] },
];
const descriptions: Record<OverlayWidget, string> = {
  hud: "Team logos and series wins over full-size gameplay.",
  frame: "Shrink the game slightly to keep all graphics outside it.",
  corner: "Rotate players, results and league facts.",
  mini: "Move a small score anywhere on screen.",
  strip: "Cycle through player names and season stats.",
  seal: "A small animated league crest.",
  bug: "The league crest and website address.",
  starting: "Count down to the match in the final hour.",
  break: "A return timer, rosters and player stats.",
  recap: "Show the last game’s score and MVP when available.",
  ending: "Thank viewers and show the final result.",
  matchup: "Series score and team records.",
  players: "Player stats, ranks and hero picks.",
  both: "Matchup bar with rotating player cards.",
};
const generalDescriptions: Partial<Record<OverlayWidget, string>> = {
  starting: "Open your stream with the league crest.",
  break: "A return timer with rotating league facts.",
  ending: "Thank viewers and share the league site.",
};

function Side({ team, left }: { team: Team; left: boolean }) {
  return (
    <div className={styles.team} data-left={left}>
      <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={60} fluid className={styles.crest} />
      <div>
        <span>{left ? "Radiant · Left" : "Dire · Right"}</span>
        <strong>{team.name}</strong>
      </div>
    </div>
  );
}

function readSide(key: string) {
  try { return sessionStorage.getItem(key) === "away"; } catch { return false; }
}

function FrameSetup() {
  const [width, setWidth] = useState(1920);
  return <div>
    <label>OBS canvas
      <select value={width} onChange={e => setWidth(Number(e.target.value))}>
        {[1280, 1920, 2560, 3840].map(n => <option key={n} value={n}>{n} × {n * 9 / 16}</option>)}
      </select>
    </label>
    <p>Fit the overlay to the canvas. In <b>Game Capture → Edit Transform</b>, use top left, no crop.</p>
    <p>Size <b>{width * 37 / 40} × {width * 9 * 37 / 640}</b> · X <b>{width * 3 / 80}</b> · Y <b>0</b></p>
  </div>;
}

function Options({ widget, match, settings, change }: {
  widget: OverlayWidget; match?: Match; settings: SourceOptions; change: (patch: SourceOptions) => void;
}) {
  const scene = scenes.includes(widget);
  const rotation = widget === "corner" || widget === "frame";
  const players = ["players", "both", "strip"].includes(widget) ||
    (rotation && (!settings.feed || settings.feed === "auto" || settings.feed === "players"));
  const notes = !!match && (scene || rotation || widget === "matchup" || widget === "both");
  const speed = players || rotation || (scene && !!match);
  return (
    <div className={styles.options}>
      {widget === "hud" && <fieldset>
        <legend>Scoreboard position</legend>
        <div className={styles.docks}>
          {[true, false].map(wings => <button type="button" key={String(wings)} aria-pressed={settings.wings === wings} onClick={() => change({ wings })}>
            {wings ? "Outside hero bar" : "Below kills"}
          </button>)}
        </div>
        <p>Check the fit with a 16:9 screenshot. It stays on your device.</p>
      </fieldset>}
      {widget === "break" && <label>Break timer
        <select value={settings.minutes} onChange={e => change({ minutes: Number(e.target.value) })}>
          {[0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(n => <option key={n} value={n}>{n ? n + " min" : "Off"}</option>)}
        </select>
      </label>}
      {widget === "frame" && <FrameSetup />}
      {widget === "recap" && <p>The last game keeps its recorded sides. Other scenes use your selection.</p>}
      {rotation && <label>Show in rotation
        <select value={settings.feed} onChange={e => change({ feed: e.target.value as CornerFeed })}>
          <option value="auto">Everything</option>
          <option value="players">Players and hero picks</option>
          <option value="teams">Teams and form</option>
          <option value="league">League facts</option>
        </select>
      </label>}
      {(speed || notes) && <details key={widget} className={styles.more}>
        <summary>Customize this graphic</summary>
        {players && match && <label>Show players from
          <select value={settings.side} onChange={e => change({ side: e.target.value as SourceOptions["side"] })}>
            <option value="both">Both teams</option>
            <option value="home">{match.home.name}</option>
            <option value="away">{match.away.name}</option>
          </select>
        </label>}
        {speed && <label>Rotate every
          <select value={settings.seconds || (scene ? 12 : 9)} onChange={e => change({ seconds: Number(e.target.value) })}>
            {[5, 6, 9, 12, 15, 20, 30, 60].map(n => <option key={n} value={n}>{n} seconds</option>)}
          </select>
        </label>}
        {widget === "corner" && <label>Hide between cards
          <select value={settings.rest} onChange={e => change({ rest: Number(e.target.value) })}>
            <option value="0">Always visible</option>
            {[15, 30, 45, 60, 90, 120].map(n => <option key={n} value={n}>{n} seconds</option>)}
          </select>
        </label>}
        {notes && <label className={styles.check}>
          <input type="checkbox" checked={settings.notes} onChange={e => change({ notes: e.target.checked })} />
          Show matchup ticker
        </label>}
      </details>}
    </div>
  );
}

export function OverlayPicker({ match, setupHref, active = true }: {
  match?: Match; setupHref?: string | null; active?: boolean;
}) {
  const available = match ? groups : general;
  const [widget, setWidget] = useState<OverlayWidget>(available[0].widgets[0]);
  const group = available.find(g => g.widgets.includes(widget))!;
  const ready = useInteractive();
  const key = match ? ["ggd2l", "radiant", match.id, match.home.id, match.away.id].join(":") : "";
  // Keep the side order for this match across layouts and back navigation.
  // The stored value is only a side, never a broadcaster URL or credential.
  const [swapped, setSwapped] = useState<boolean | null>(null);
  const reversed = swapped ?? (!!match && ready && readSide(key));
  const [choices, setChoices] = useState<Partial<Record<OverlayWidget, SourceOptions>>>({});
  const settings: SourceOptions = {
    side: "both", notes: true, wings: true, minutes: 5, feed: "auto", rest: 0,
    ...choices[widget], radiant: reversed ? "away" : "home",
  };
  function swap() {
    setSwapped(!reversed);
    try { sessionStorage.setItem(key, reversed ? "home" : "away"); } catch { /* works without storage */ }
  }
  function change(patch: SourceOptions) {
    setChoices(prev => ({ ...prev, [widget]: { ...prev[widget], ...patch } }));
  }
  const mark = widget === "seal" || widget === "bug";
  const description = (w: OverlayWidget) => (!match && generalDescriptions[w]) || descriptions[w];
  const items = group.widgets.map(w => OVERLAY_WIDGETS.find(item => item.widget === w)!);
  const pinnedRoster = (widget === "strip" || widget === "players") && settings.side !== "both";
  const ordered = match && !mark;
  return (
    <div className={styles.picker}>
      {ordered && <div className={styles.sides}>
        <Side team={reversed ? match.away : match.home} left />
        <div className={styles.swapControl}>
          <button className={styles.swap} type="button" onClick={swap} disabled={!ready}>
            <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 8h17l-5-5m6 13H4l5 5" />
            </svg>
            Swap sides
          </button>
          <small>{pinnedRoster ? "One team pinned" : <>OBS Interact → <kbd>S</kbd></>}</small>
        </div>
        <Side team={reversed ? match.home : match.away} left={false} />
        <span role="status" className="sr-only">Radiant on the left, {reversed ? match.away.name : match.home.name}. Dire on the right, {reversed ? match.home.name : match.away.name}.</span>
      </div>}
      <div className={styles.groups} role="group" aria-label="Graphic category">
        {available.map(g => <button type="button" key={g.name} aria-pressed={g === group} onClick={() => {
          if (g !== group) setWidget(g.widgets[0]);
        }}>
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
            <path d={g.path} />
          </svg>{g.name}
        </button>)}
      </div>
      <div className={styles.body}>
        <div className={styles.graphic}>
          <div role="group" aria-label="Choose a graphic" className={styles.list}>
            {items.map(item => <button type="button" key={item.widget} aria-pressed={widget === item.widget}
              onClick={() => setWidget(item.widget)}>
              <span className={styles.radio} />
              <span><strong>{item.label}</strong><span>{description(item.widget)}</span></span>
            </button>)}
          </div>
          <div className={styles.compact}>
            <select aria-label="Choose a graphic" value={widget} onChange={e => setWidget(e.target.value as OverlayWidget)}>
              {items.map(item => <option key={item.widget} value={item.widget}>{item.label}</option>)}
            </select>
            <p>{description(widget)}</p>
          </div>
        </div>
        <Options widget={widget} match={match} settings={settings} change={change} />
        <OverlaySource key={widget} matchId={match?.id ?? "league"} widget={widget} settings={settings} active={active && ready} />
      </div>
      <div className={styles.foot}>
        {ordered && (pinnedRoster
          ? <p>Player cards stay with your selected team. Choose <b>Both teams</b> to rotate Radiant first.</p>
          : <p><b>Already in OBS?</b> Right-click the source → <b>Interact</b> → press <kbd>S</kbd> to swap sides for that source.</p>)}
        {widget === "break" && <p>In OBS Interact, <kbd>R</kbd> restarts the timer. <kbd>+</kbd> and <kbd>−</kbd> adjust it by a minute.</p>}
        {widget === "bug" && <p>In OBS Interact, click the watermark to hide or show the website address.</p>}
        {match && <p>Match links have no delay. {setupHref && <Link href={setupHref}>Set up a permanent source with a delay</Link>}</p>}
      </div>
    </div>
  );
}
