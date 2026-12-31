"use client";

import { useId, useState, type PointerEvent } from "react";
import { HeroIcon } from "@/components/hero-icon";
import {
  LANE_EVEN,
  comeback,
  laneResults,
  storyMoments,
  type GameStory,
  type StoryEvent,
  type StoryEventKind,
} from "@/lib/game-story";
import { heroById } from "@/lib/heroes";
import { cn, formatNetWorth } from "@/lib/utils";

type Sides = { radiant: string; dire: string };
/** Who played each hero, by hero id. A hero appears once a game. */
type Players = ReadonlyMap<number, string>;

/**
 * How a game went: the gold lead through the game, the draft in order, the
 * lanes at ten minutes and the big moments. League match pages and inhouse
 * results show the same panel. Each part appears once OpenDota has it: the
 * draft with the result, the rest when the replay is read.
 */
export function GameStoryPanel({
  story,
  sides,
  players,
  radiantWin,
  className,
}: {
  story: GameStory;
  sides: Sides;
  players: Players;
  radiantWin: boolean;
  className?: string;
}) {
  const lanes = laneResults(story);
  const moments = storyMoments(story);
  return (
    <div className={cn("min-w-0 space-y-4 rounded-xl border border-line bg-bg/35 p-3", className)}>
      {story.gold.length ? <GoldGraph story={story} sides={sides} radiantWin={radiantWin} /> : null}
      {story.draft.length ? <Draft story={story} sides={sides} players={players} /> : null}
      {lanes.length || moments.length ? (
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
          {lanes.length ? (
            <section className="min-w-0">
              <Heading>Lanes at 10 minutes</Heading>
              <ul className="mt-2 space-y-1.5">
                {lanes.map(({ lane, radiantHero, direHero, lead }) => {
                  const even = Math.abs(lead) < LANE_EVEN;
                  return (
                    <li key={lane} className="flex items-center gap-2 text-sm">
                      <span className="w-14 shrink-0 text-xs text-muted">{lane}</span>
                      <Hero id={radiantHero} players={players} dim={!even && lead < 0} />
                      <span className="text-xs text-muted">vs</span>
                      <Hero id={direHero} players={players} dim={!even && lead > 0} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {even ? "Even" : (
                          <>
                            {lead > 0 ? sides.radiant : sides.dire}{" "}
                            <span className="font-mono text-xs text-accent">+{formatNetWorth(Math.abs(lead))}</span>
                          </>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {moments.length ? (
            <section className="min-w-0">
              <Heading>Big moments</Heading>
              <ul className="mt-2 space-y-1.5">
                {moments.map(({ key, heroId, text }) => (
                  <li key={key} className="flex items-center gap-2 text-sm">
                    <Hero id={heroId} players={players} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-medium">{text}</span>
                      <span className="text-muted">{` · ${players.get(heroId) ?? heroById(heroId)?.name ?? "Unknown"}`}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-semibold text-muted">{children}</h3>;
}

function Hero({ id, size = 26, players, title, dim, className }: {
  id: number; size?: number; players?: Players; title?: string; dim?: boolean; className?: string;
}) {
  const hero = heroById(id);
  const who = players?.get(id);
  if (!hero) {
    return <span role="img" aria-label="Unknown hero" style={{ width: size, height: size }} className="shrink-0 rounded-md border border-line/70 bg-surface-2" />;
  }
  return <HeroIcon hero={hero} size={size} title={title ?? (who ? `${hero.name}, ${who}` : hero.name)} className={cn(dim && "opacity-45", className)} />;
}

// ---- The draft ---------------------------------------------------------------

function Draft({ story, sides, players }: { story: GameStory; sides: Sides; players: Players }) {
  let pickNo = 0;
  const steps = story.draft.map((step) => ({ ...step, no: step.pick ? ++pickNo : null }));
  const firstPick = steps.find((step) => step.pick);
  return (
    <section className="min-w-0">
      <Heading>Draft</Heading>
      <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
        {[true, false].map((radiant) => {
          const mine = steps.filter((step) => step.radiant === radiant);
          const bans = mine.filter((step) => !step.pick);
          return (
            <div key={String(radiant)} className="min-w-0">
              <p className="flex items-baseline gap-2 text-sm">
                <span className={cn("min-w-0 font-medium [overflow-wrap:anywhere]", radiant ? "text-emerald-300" : "text-rose-300")}>
                  {radiant ? sides.radiant : sides.dire}
                </span>
                {firstPick?.radiant === radiant ? <span className="shrink-0 text-xs text-muted">first pick</span> : null}
              </p>
              <ol className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Picks, in order">
                {mine.filter((step) => step.pick).map((step) => (
                  <li key={step.heroId} className="text-center">
                    <Hero id={step.heroId} size={44} players={players} />
                    <span className="block font-mono text-[11px] leading-4 text-muted">
                      <span className="sr-only">pick </span>{step.no}
                    </span>
                  </li>
                ))}
              </ol>
              {bans.length ? (
                <div className="mt-1 flex items-center gap-2">
                  <span className="shrink-0 text-xs text-muted">Bans</span>
                  <ol className="flex flex-wrap gap-1" aria-label="Bans, in order">
                    {bans.map((step) => (
                      <li key={step.heroId} className="relative">
                        <Hero id={step.heroId} size={28} className="opacity-70 saturate-50" />
                        <span aria-hidden className="absolute inset-x-0 top-1/2 h-px -rotate-45 bg-rose-300/80" />
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---- The gold graph ----------------------------------------------------------

const EVENT_NAME: Record<StoryEventKind, string> = {
  tower: "Tower", barracks: "Barracks", roshan: "Roshan", tormentor: "Tormentor",
};
/** Towers fall all game, so only the objectives that turn one get a mark. */
const MARKED = new Set<StoryEventKind>(["roshan", "barracks"]);

const H = 100;

function GoldGraph({ story, sides, radiantWin }: { story: GameStory; sides: Sides; radiantWin: boolean }) {
  const id = useId();
  const [at, setAt] = useState<number | null>(null);
  const { gold } = story;
  const last = gold.length - 1;
  // The even line sits where the game puts it: a one-sided game fills the
  // height, and the side that never led still keeps room for its name.
  const peak = Math.max(1_000, ...gold.map(Math.abs));
  const up = Math.max(peak * 0.35, ...gold) * 1.08;
  const down = Math.max(peak * 0.35, ...gold.map((v) => -v)) * 1.08;
  const y = (v: number) => ((up - v) / (up + down)) * H;
  const even = y(0);
  const line = gold.map((v, i) => `${i ? "L" : "M"}${i},${y(v).toFixed(2)}`).join("");
  const area = `${line}L${last},${even}L0,${even}Z`;
  const x = (minute: number) => `${(Math.min(last, Math.max(0, minute)) / last) * 100}%`;
  const behind = comeback(story, radiantWin);
  const leader = (v: number) => (v > 0 ? sides.radiant : sides.dire);
  const winner = radiantWin ? sides.radiant : sides.dire;
  const marks = story.events.filter((e) => MARKED.has(e.kind));
  const near = at === null ? [] : story.events.filter((e) => Math.floor(e.at / 60) === at);

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width) setAt(Math.min(last, Math.max(0, Math.round(((event.clientX - box.left) / box.width) * last))));
  };

  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Heading>Gold lead</Heading>
        <p className="min-h-5 text-right text-xs text-muted" aria-live="off">
          {at === null ? (
            behind ? `${winner} came back from ${formatNetWorth(behind.gold)} down` : null
          ) : (
            <>
              <span className="font-mono text-fg">{at}:00</span>
              {gold[at] === 0 ? " even" : (
                <>{` ${leader(gold[at])} `}<span className="font-mono text-accent">+{formatNetWorth(Math.abs(gold[at]))}</span></>
              )}
              {near.length ? ` · ${eventText(near, sides)}` : null}
            </>
          )}
        </p>
      </div>
      <div
        role="img"
        aria-label={goldSummary(story, sides, radiantWin)}
        className="relative mt-1.5 h-32 touch-pan-y sm:h-40"
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setAt(null)}
      >
        <svg viewBox={`0 0 ${last} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          <clipPath id={`${id}-up`}><rect x="0" y="0" width={last} height={even} /></clipPath>
          <clipPath id={`${id}-down`}><rect x="0" y={even} width={last} height={H - even} /></clipPath>
          {([["up", "fill-emerald-400/20", "stroke-emerald-300"], ["down", "fill-rose-400/20", "stroke-rose-300"]] as const).map(([half, fill, stroke]) => (
            <g key={half} clipPath={`url(#${id}-${half})`}>
              <path d={area} className={fill} />
              <path d={line} className={cn("fill-none", stroke)} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </g>
          ))}
          <line x1="0" x2={last} y1={even} y2={even} className="stroke-line" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
        <span aria-hidden className="absolute left-0 top-0 max-w-[45%] truncate text-xs text-emerald-300/90">{sides.radiant}</span>
        <span aria-hidden className="absolute bottom-0 left-0 max-w-[45%] truncate text-xs text-rose-300/90">{sides.dire}</span>
        {marks.map((e, i) => (
          <span
            key={i}
            aria-hidden
            style={{ left: x(e.at / 60), top: `${even}%` }}
            className={cn(
              "absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 border-2 border-bg",
              e.kind === "roshan" ? "rotate-45" : "rounded-full",
              e.radiant ? "bg-emerald-300" : "bg-rose-300",
            )}
          />
        ))}
        {at !== null ? (
          <>
            <span aria-hidden style={{ left: x(at) }} className="absolute inset-y-0 w-px bg-fg/40" />
            <span aria-hidden style={{ left: x(at), top: `${y(gold[at])}%` }} className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg ring-2 ring-bg" />
          </>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 text-[11px] text-muted">
        <span className="font-mono">0:00</span>
        {marks.length ? (
          <span className="flex items-center gap-3">
            {marks.some((e) => e.kind === "roshan") ? <span className="flex items-center gap-1.5"><span aria-hidden className="h-1.5 w-1.5 rotate-45 bg-muted" />Roshan</span> : null}
            {marks.some((e) => e.kind === "barracks") ? <span className="flex items-center gap-1.5"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-muted" />Barracks</span> : null}
          </span>
        ) : null}
        <span className="font-mono">{last}:00</span>
      </div>
    </section>
  );
}

/** "Owls: Roshan, 2 towers" for one minute's objectives. */
function eventText(events: StoryEvent[], sides: Sides): string {
  return [true, false].flatMap((radiant) => {
    const counts = new Map<StoryEventKind, number>();
    for (const e of events) if (e.radiant === radiant) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
    if (!counts.size) return [];
    const parts = [...counts].map(([kind, n]) =>
      n === 1 ? EVENT_NAME[kind] : kind === "tower" ? `${n} towers` : `${EVENT_NAME[kind]} ×${n}`);
    return [`${radiant ? sides.radiant : sides.dire}: ${parts.join(", ")}`];
  }).join(" · ");
}

/** The graph in words, for a screen reader. */
function goldSummary(story: GameStory, sides: Sides, radiantWin: boolean): string {
  const top = Math.max(...story.gold);
  const low = Math.min(...story.gold);
  const lead = (name: string, gold: number) =>
    gold > 0 ? `${name}'s biggest lead was ${gold.toLocaleString("en-US")} gold.` : `${name} never led.`;
  return [
    `Gold lead over ${story.gold.length - 1} minutes.`,
    lead(sides.radiant, top),
    lead(sides.dire, -low),
    `${radiantWin ? sides.radiant : sides.dire} won.`,
  ].join(" ");
}
