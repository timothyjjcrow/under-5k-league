"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Avatar, Card, HeroIcon, buttonClasses } from "@/components/ui";
import { HEROES, heroById, searchHeroes, type Hero } from "@/lib/heroes";
import { DOTA_ROLES } from "@/lib/roles";
import {
  LANES, MEMBER_LIMIT, POOL_LIMIT, assignPlayer, emptyDraft, fillOpenRoles, occupiedSlots, setDraftHero,
  type DraftTeam, type HeroSlot, type PoolMember, type RoomDraft, type RoomPool,
} from "@/lib/room-draft";
import type { RoomPerson } from "@/lib/team-room";
import { cn } from "@/lib/utils";

const control = "max-w-full min-w-0 min-h-11 rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:text-sm";
const tool = buttonClasses("secondary", "sm", "min-h-11 sm:min-h-9");
const chip = cn(tool, "aria-pressed:border-accent/60 aria-pressed:bg-accent/10 aria-pressed:text-accent");
const touch = "rounded-lg border border-line-soft bg-surface-2/60 hover:border-accent/60 focus-visible:outline-2 focus-visible:outline-accent";
const sides = { us: "Our team", them: "Opponent" };

function heroesFor(ids: number[]) {
  return Array.from(new Set(ids), id => heroById(id)).filter((h): h is Hero => h !== null);
}

function toggle<T>(values: T[], item: T) {
  return values.includes(item) ? values.filter(v => v !== item) : [...values, item];
}

// Keep undo local to this editor. If a teammate reloads the board or the
// room replaces the snapshot, an older history must not overwrite it.
function useHistory<T extends RoomPool | RoomDraft>(value: T, onChange: (next: T) => void) {
  const [trail, setTrail] = useState({ past: [] as T[], present: value, future: [] as T[] });
  const fresh = JSON.stringify(value) !== JSON.stringify(trail.present);
  const past = fresh ? [] : trail.past;
  const future = fresh ? [] : trail.future;
  function edit(next: T) {
    if (value === next) return;
    setTrail({ past: [...past.slice(-49), value], present: next, future: [] });
    onChange(next);
  }
  function step(undo: boolean) {
    const next = (undo ? past : future).at(-1);
    if (!next) return;
    setTrail({
      present: next,
      past: undo ? past.slice(0, -1) : [...past, value],
      future: undo ? [...future, value] : future.slice(0, -1),
    });
    onChange(next);
  }
  const draft = "side" in value;
  return {
    edit,
    controls: <>
      <button type="button" className={tool} data-draft-undo={draft || undefined} data-pool-undo={!draft || undefined}
        disabled={!past.length} onClick={() => step(true)}>Undo</button>
      <button type="button" className={tool} data-draft-redo={draft || undefined} data-pool-redo={!draft || undefined}
        disabled={!future.length} onClick={() => step(false)}>Redo</button>
    </>,
  };
}

type LibraryOptions = {
  title: string;
  suggested: number[];
  suggestionLabel: string;
  selected: number[];
  pick: (id: number) => void;
  close: () => void;
  draft?: { slot: HeroSlot; used: Map<number, HeroSlot>; clear: () => void };
};

function HeroLibrary({ title, suggested, suggestionLabel, selected, pick, close, draft }: LibraryOptions) {
  const label = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [onlySuggested, setOnlySuggested] = useState(false);
  const [onlyFree, setOnlyFree] = useState(false);
  const choices = heroesFor(suggested);
  const choicesById = new Set(choices.map(h => h.id));
  const search = query.trim() ? searchHeroes(query, HEROES.length) : HEROES;
  const results = (onlySuggested && choices.length ? search.filter(h => choicesById.has(h.id)) : search)
    .filter(h => !onlyFree || !draft?.used.has(h.id));
  const chosen = new Set(selected);
  const full = !draft && chosen.size >= POOL_LIMIT;
  useEffect(() => { dialog.current?.showModal(); }, []);
  function dismiss() {
    dialog.current?.close();
    close();
  }
  function select(id: number) {
    pick(id);
    if (draft) dismiss();
  }

  return (
    <dialog ref={dialog} aria-labelledby={label} onCancel={close}
      className="m-auto max-h-[92dvh] w-[min(46rem,94vw)] max-w-none overflow-hidden rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/75">
      <div className="flex max-h-[90dvh] min-w-0 flex-col text-sm">
        <div className="shrink-0 space-y-2 border-b border-line px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <h4 id={label} className="min-w-0 font-semibold [overflow-wrap:anywhere]">{title}</h4>
            <button type="button" data-room-hero-done onClick={dismiss} className={tool}>{draft ? "Close" : "Done"}</button>
          </div>
          <input data-room-hero-search type="search" aria-label="Search heroes" autoComplete="off"
            placeholder="Search heroes or aliases" value={query} maxLength={64}
            className={cn(control, "w-full")} onChange={e => {
              setQuery(e.target.value);
              scroll.current?.scrollTo(0, 0);
            }} />
          <div className="flex flex-wrap items-center gap-1.5">
            {!!choices.length && <button type="button" className={chip} aria-pressed={onlySuggested}
              onClick={() => { setOnlySuggested(!onlySuggested); scroll.current?.scrollTo(0, 0); }}>
              {suggestionLabel} · {choices.length}
            </button>}
            {draft && <button type="button" className={chip} aria-pressed={onlyFree}
              onClick={() => setOnlyFree(!onlyFree)}>Available only</button>}
            {draft && selected.length > 0 && (
              <button type="button" className={cn(tool, "text-danger-soft")} data-room-hero-clear
                onClick={() => { draft.clear(); dismiss(); }}>Clear slot</button>
            )}
            {!draft && <span className="text-xs text-muted" role="status">
              {chosen.size} / {POOL_LIMIT} heroes{full && " · Remove one to add another"}
            </span>}
          </div>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-3" ref={scroll}>
          {results.length > 0 ? (
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4">
              {results.map(hero => {
                const current = chosen.has(hero.id);
                const taken = draft?.used.get(hero.id);
                const movable = taken && draft && taken.side === draft.slot.side && taken.kind === "picks" && draft.slot.kind === "picks";
                const hint = current ? (draft ? "Current" : "✓ In pool")
                  : movable ? (selected.length ? "Swap with " : "Move from ") + DOTA_ROLES[taken.index].short
                  : taken ? sides[taken.side] + (taken.kind === "bans" ? " ban" : " pick")
                  : choicesById.has(hero.id) ? suggestionLabel : "";
                return (
                  <button key={hero.id} type="button" data-room-hero={hero.id} aria-pressed={current}
                    disabled={(!current && full) || (!!taken && !movable && !current)} onClick={() => select(hero.id)}
                    className={cn(touch, "flex min-h-14 min-w-0 items-center gap-1.5 px-1.5 py-2 text-left text-xs disabled:opacity-50",
                      current && "border-accent bg-accent/10")}>
                    <span aria-hidden><HeroIcon hero={hero} size={27} /></span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-medium">{hero.name}</span>
                      {hint && <span className={cn("block text-xs", current || movable ? "text-accent" : "text-muted")}>{hint}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : <p className="p-4 text-sm text-muted">No matching heroes. Try a shorter name or turn off a filter.</p>}
        </div>
      </div>
    </dialog>
  );
}

type PoolProps = { viewerId?: string; people: RoomPerson[]; value: RoomPool; onChange: (next: RoomPool) => void };

export function RoomPoolEditor({ viewerId, value, onChange, people }: PoolProps) {
  const { edit, controls } = useHistory(value, onChange);
  const [activeId, setActiveId] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const byId = new Map(value.members.map(row => [row.userId, row]));
  const former = value.members.filter(row => !people.some(person => person.id === row.userId));
  // Opens on the reader's own row, the one they came to fill in.
  const person = people.find(p => p.id === activeId) ?? people.find(p => p.id === viewerId) ?? people[0];
  const current: PoolMember = byId.get(person?.id) ?? { userId: person?.id, positions: [], lanes: [], heroes: [] };
  const played = heroesFor(person?.heroes ?? []);
  const capacity = !byId.has(person?.id) && byId.size >= MEMBER_LIMIT;
  function update(change: Partial<Pick<PoolMember, "positions" | "lanes" | "heroes">>) {
    const next = { ...current, ...change };
    const members = value.members.filter(row => row.userId !== current.userId);
    if (next.positions.length || next.lanes.length || next.heroes.length) members.push(next);
    if (members.length <= MEMBER_LIMIT) edit({ members });
  }
  const changeHero = (id: number) => {
    const heroes = toggle(current.heroes, id);
    if (heroes.length <= POOL_LIMIT) update({ heroes });
  };
  return (
    <section className="min-w-0 space-y-3 [overflow-wrap:anywhere]" data-room-pool>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Shared hero pools</h3>
        <div className="flex gap-2">{controls}</div>
      </div>
      <p className="text-sm text-muted">Choose a player to update their positions, lanes and comfort picks across all plans.</p>
      {people.length ? <div role="group" aria-label="Choose a player"
        className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
        {people.map(p => {
          const row = byId.get(p.id);
          const roles = row?.positions.length ? "Pos " + row.positions.join(", ") : "Any role";
          return (
            <button type="button" data-pool-player={p.id} key={p.id} aria-pressed={p.id === person.id}
              className={cn(touch, "min-w-0 space-y-1.5 p-2.5 text-left aria-pressed:border-accent aria-pressed:bg-accent/10")}
              onClick={() => { setActiveId(p.id); setBrowsing(false); }}>
              <span className="flex items-center gap-2 text-sm font-medium">
                <Avatar name={p.name} src={p.avatar} size={26} />
                <span className="min-w-0">{p.name}{p.captain && <span className="block text-xs text-muted">Captain</span>}</span>
              </span>
              <span className="block text-xs text-muted">{roles} · {row?.heroes.length ?? 0} heroes</span>
            </button>
          );
        })}
      </div> : <p className="text-sm text-muted">The pool opens when players join this roster.</p>}
      {capacity && <p role="status">Remove a former player below to make room for this player.</p>}
      {person && !capacity && (
        <Card className="min-w-0 space-y-4 p-3 sm:p-4">
          <h4 className="font-semibold">{person.name}</h4>
          <p className="text-xs text-muted">Select in order of preference. Click again to remove a choice.</p>
          <div className="grid gap-4 md:grid-cols-2">
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">Preferred positions</legend>
              <div className="flex flex-wrap gap-1.5">
                {DOTA_ROLES.map(({ key, label }) => {
                  const rank = current.positions.indexOf(key);
                  return <button type="button" className={chip} key={key} data-pool-position={key}
                    aria-pressed={rank >= 0} onClick={() => update({ positions: toggle(current.positions, key) })}>
                    {rank >= 0 && <span className="font-bold">#{rank + 1}</span>}{key} · {label}
                  </button>;
                })}
              </div>
            </fieldset>
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">Preferred lanes</legend>
              <div className="flex flex-wrap gap-1.5">
                {LANES.map(({ key, label }) => {
                  const rank = current.lanes.indexOf(key);
                  return <button type="button" className={chip} key={key} data-pool-lane={key}
                    aria-pressed={rank >= 0} onClick={() => update({ lanes: toggle(current.lanes, key) })}>
                    {rank >= 0 && <span className="font-bold">#{rank + 1}</span>}{label}
                  </button>;
                })}
              </div>
            </fieldset>
          </div>
          <div className="space-y-2 border-t border-line-soft pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Comfort picks · {current.heroes.length} / {POOL_LIMIT}</p>
              <button type="button" data-pool-add className={buttonClasses("accent", "sm", "min-h-11")}
                onClick={() => setBrowsing(true)}>Choose heroes</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {heroesFor(current.heroes).map(hero => (
                <button type="button" key={hero.id} data-pool-hero={hero.id} aria-label={"Remove " + hero.name}
                  className={tool} onClick={() => changeHero(hero.id)}>
                  <HeroIcon hero={hero} size={24} />{hero.name} ×
                </button>
              ))}
            </div>
            {!!played.length && <div className="space-y-2">
              <p className="text-xs text-muted">From league games · Add a hero to this pool</p>
              <div className="flex flex-wrap gap-2">
                {played.map(hero => {
                  const selected = current.heroes.includes(hero.id);
                  return <button key={hero.id} type="button" disabled={selected || current.heroes.length >= POOL_LIMIT}
                    data-pool-suggest={hero.id} className={tool} onClick={() => changeHero(hero.id)}>
                    <HeroIcon hero={hero} size={22} />{hero.name}{selected ? " ✓" : " +"}
                  </button>;
                })}
              </div>
            </div>}
          </div>
          {browsing && <HeroLibrary title={"Heroes for " + person.name} suggested={person.heroes}
            suggestionLabel="Played in league" selected={current.heroes} pick={changeHero} close={() => setBrowsing(false)} />}
        </Card>
      )}
      {!!former.length && <details className="rounded-lg border border-line-soft p-3 text-sm">
        <summary className="cursor-pointer">Former players · {former.length}</summary>
        {former.map((row, index) => (
          <div key={row.userId} className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span>Former player {index + 1} · {heroesFor(row.heroes).map(h => h.name).join(", ") || "No picks"}</span>
            <button type="button" className={tool} onClick={() => edit({ members: value.members.filter(m => m !== row) })}>
              Remove from pool
            </button>
          </div>
        ))}
      </details>}
    </section>
  );
}

type DraftProps = {
  value: RoomDraft; onChange: (next: RoomDraft) => void; people: RoomPerson[]; pool: RoomPool;
};

export function RoomDraftEditor({ value, onChange, people, pool }: DraftProps) {
  const { edit, controls } = useHistory(value, onChange);
  const [target, setTarget] = useState<HeroSlot | null>(null);
  const [clearing, setClearing] = useState<RoomDraft | null>(null);
  const roster = new Map(people.map(p => [p.id, p]));
  const choices = new Map(pool.members.filter(m => roster.has(m.userId)).map(m => [m.userId, m]));
  const ready = fillOpenRoles(value, pool, [...roster.keys()]);
  const used = occupiedSlots(value);
  const selected = target ? value[target.side][target.kind][target.index] : null;
  const assigned = target?.side === "us" && target.kind === "picks" && value.players[target.index];
  const assignedPool = assigned && choices.get(assigned)?.heroes;
  const teamPool = [...choices.values()].flatMap(row => row.heroes);
  const board = (side: DraftTeam) => {
    const ourPick = side === "us";
    const radiant = (value.side === "radiant") === ourPick;
    const { picks, bans } = value[side];
    return (
      <Card key={side} className={cn("min-w-0 border-t-2 p-3", radiant ? "border-t-success" : "border-t-danger-soft")}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
          <h4 className="font-semibold">
            {sides[side]} · <span className={radiant ? "text-success" : "text-danger-soft"}>{radiant ? "Radiant" : "Dire"}</span>
          </h4>
          <span className="text-xs text-muted">
            {value.first === side ? "First pick · " : ""}{picks.filter(Boolean).length} / 5 picks
          </span>
        </div>
        <div className="space-y-2">
          {DOTA_ROLES.map(({ key, label, short }, i) => {
            const heroId = picks[i];
            const hero = heroId && heroById(heroId);
            const holder = value.players[i];
            const current = holder && choices.get(holder);
            const matching = heroId ? people.filter(p => choices.get(p.id)?.heroes.includes(heroId)) : [];
            return (
              <div key={key} className="min-w-0 rounded-lg border border-line-soft bg-bg/30 p-2">
                <button type="button" data-draft-slot={side + "-pick-" + key}
                  className={cn(touch, "flex min-h-12 w-full min-w-0 items-center gap-2 px-2 text-left text-sm")}
                  aria-label={sides[side] + " " + short + " " + label + (hero ? " · Change " + hero.name : " · Choose hero")}
                  onClick={() => setTarget({ side, kind: "picks", index: i })}>
                  <span className="font-display text-lg text-muted">{key}</span>
                  {hero ? <HeroIcon hero={hero} size={30} /> : (
                    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-line text-lg text-accent">+</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted">{label}</span>
                    <span className="font-semibold">{hero ? hero.name : "Pick hero"}</span>
                  </span>
                  {hero && <span className="text-xs text-muted">Edit</span>}
                </button>
                {ourPick && (
                  <div className="mt-2 grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-1.5">
                    <select aria-label={short + " player"} data-draft-player={key} className={control} value={holder ?? ""}
                      onChange={e => edit(assignPlayer(value, i, e.target.value || null))}>
                      <option value="">Unassigned</option>
                      {holder && !roster.has(holder) && <option value={holder}>Former player</option>}
                      {people.map(p => {
                        const other = value.players.indexOf(p.id);
                        const pref = choices.get(p.id)?.positions.indexOf(key) ?? -1;
                        return <option key={p.id} value={p.id}>
                          {p.name}{other >= 0 && other !== i ? " · Swap with pos " + (other + 1) : pref >= 0 ? " · Preference #" + (pref + 1) : ""}
                        </option>;
                      })}
                    </select>
                    <select aria-label={short + " lane"} data-draft-lane={key} className={control} value={value.lanes[i]}
                      onChange={e => {
                        const lane = LANES.find(l => l.key === e.target.value);
                        if (lane) edit({ ...value, lanes: value.lanes.map((key, j) => i === j ? lane.key : key) });
                      }}>
                      {LANES.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
                    </select>
                  </div>
                )}
                {ourPick && current && (
                  <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted">
                    {current.positions.length > 0 && !current.positions.includes(key) && <span>Outside preferred roles</span>}
                    {current.lanes.length > 0 && !current.lanes.includes(value.lanes[i]) && <span>Outside preferred lanes</span>}
                    {heroId && !!current.heroes.length && (current.heroes.includes(heroId)
                      ? <span className="text-success">Comfort pick</span>
                      : <span className="text-accent">Outside hero pool</span>)}
                  </div>
                )}
                {ourPick && !!matching.length && !holder && (
                  <p className="mt-1 text-xs text-muted">In pool · {matching.map(p => p.name).join(", ")}</p>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Bans</span>
          <span className="text-xs text-muted">{bans.filter(Boolean).length} / {bans.length}</span>
        </div>
        <div className="mt-1.5 grid gap-1.5 [grid-template-columns:repeat(auto-fit,minmax(3.25rem,1fr))]">
          {bans.map((heroId, i) => {
            const hero = heroId && heroById(heroId);
            return (
              <button type="button" key={i} data-draft-slot={side + "-ban-" + (i + 1)}
                className={cn(touch, "flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 p-1 text-xs text-muted")}
                aria-label={sides[side] + " ban " + (i + 1) + (hero ? " · Change " + hero.name : " · Choose hero")}
                onClick={() => setTarget({ side, kind: "bans", index: i })}>
                {hero ? <><HeroIcon hero={hero} size={28} /><span className="max-w-full">{hero.name}</span></>
                  : <><span aria-hidden className="text-base">+</span>Ban {i + 1}</>}
              </button>
            );
          })}
        </div>
      </Card>
    );
  };

  return (
    <section data-room-draft className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Draft planner</h3>
        <div className="flex flex-wrap items-center gap-2">
          {controls}
          <button type="button" className={tool} data-draft-clear onClick={() => setClearing(value)}
            disabled={JSON.stringify(value) === JSON.stringify(emptyDraft())}>Reset draft</button>
        </div>
      </div>
      {clearing && JSON.stringify(clearing) === JSON.stringify(value) && (
        <div role="group" aria-label="Reset draft" className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 p-2 text-sm">
          <span>Clear both lineups, bans and assignments?</span>
          <button type="button" className={buttonClasses("danger", "sm", "min-h-11")} data-draft-confirm
            onClick={() => { edit(emptyDraft()); setClearing(null); }}>Clear draft</button>
          <button type="button" className={tool} onClick={() => setClearing(null)}>Cancel</button>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 gap-1 text-sm">Our side
          <select className={control} data-draft-side value={value.side}
            onChange={e => edit({ ...value, side: e.target.value === "dire" ? "dire" : "radiant" })}>
            <option value="radiant">Radiant</option>
            <option value="dire">Dire</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm">First pick
          <select className={control} data-draft-first value={value.first}
            onChange={e => edit({ ...value, first: e.target.value === "them" ? "them" : "us" })}>
            <option value="us">Our team</option>
            <option value="them">Opponent</option>
          </select>
        </label>
        <button type="button" className={buttonClasses("accent", "md", "min-h-11")} data-draft-fill
          disabled={ready === value} onClick={() => edit(ready)}>Fill open roles</button>
      </div>
      <p className="text-sm text-muted">
        Draft in any order. Choose a teammate’s pick to swap heroes.
        Fill open roles uses saved hero pools and positions, keeping manual assignments.
      </p>
      <div className="grid min-w-0 items-start gap-3 lg:grid-cols-2">
        {board("us")}{board("them")}
      </div>
      {target && (
        <HeroLibrary title={sides[target.side] + " · " + (target.kind === "bans"
          ? "Ban " + (target.index + 1) : DOTA_ROLES[target.index].label)}
          suggested={assignedPool && assignedPool.length ? assignedPool : teamPool}
          suggestionLabel={assignedPool && assignedPool.length ? "Player pool" : "Team pool"}
          selected={selected ? [selected] : []} close={() => setTarget(null)}
          pick={id => edit(setDraftHero(value, target, id))}
          draft={{ slot: target, used, clear: () => edit(setDraftHero(value, target, null)) }} />
      )}
    </section>
  );
}
