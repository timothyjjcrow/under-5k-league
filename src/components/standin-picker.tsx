"use client";

import { useId, useState } from "react";
import { SubmitButton } from "@/components/action-form";
import { DiscordTag } from "@/components/discord-tag";
import { PlayerLink } from "@/components/ui";
import { DOTA_ROLES } from "@/lib/roles";
import {
  STANDIN_MMR_ALLOWANCE,
  standinMmrLabel,
  standinPickOutcome,
  standinPickerGroups,
  type StandinPickerCover,
  type StandinPickerStandin,
} from "@/lib/standin";
import { cn } from "@/lib/utils";

export type StandinPickerCoverOption = StandinPickerCover & {
  /** The option's text: the player (or the empty seat) and their MMR. */
  label: string;
  name: string;
  needsCover: boolean;
  positions: string[];
};

export type StandinPickerStandinOption = StandinPickerStandin & {
  name: string;
  positions: string[];
  discordLinked: boolean;
  discordName: string | null;
  /** "2,100 MMR · 4/5 · no Discord": what the option says after the name. */
  detail: string;
};

const SELECT =
  "h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2/50 px-2 text-base text-fg sm:h-10 sm:text-sm";
const LABEL =
  "block text-xs font-semibold uppercase tracking-wide text-muted";

/**
 * The captain's assign form, inside the Standins card's <ActionForm>: who
 * needs cover first, then the standin. Once a seat is chosen the standin list
 * is grouped by what picking each one does (books straight away, or needs the
 * other captain's OK), and the line under it and the button say the same
 * before anything is sent. The rule is `standinPickOutcome`, the server's
 * own, so the form and the toast agree; the server still decides.
 */
export function StandinPicker({
  covers,
  standins: pool,
  preselect: loneOut,
  otherTeamName,
  scheduleRevision,
}: {
  covers: StandinPickerCoverOption[];
  standins: StandinPickerStandinOption[];
  /** The lone uncovered OUT player, chosen for the captain. */
  preselect: string | null;
  /** The team whose captain answers a request. */
  otherTeamName: string;
  scheduleRevision: number;
}) {
  const id = useId();
  const seats = covers.filter((c) => c.needsCover);
  const preselect = seats.length === 1 ? loneOut ?? seats[0].value : null;
  const [coverPick, setCoverPick] = useState(preselect ?? "");
  const [standinPick, setStandinPick] =
    useState<StandinPickerStandinOption | null>(null);
  const [group, setGroup] = useState<"all" | "book" | "ask" | "offered">("all");
  const [search, setSearch] = useState("");
  const [position, setPosition] = useState("");
  const term = search.trim().toLowerCase();
  const matches = pool.filter((player) =>
    (!position || player.positions.includes(position)) &&
    (!term || player.name.toLowerCase().includes(term)),
  );
  // A refresh can take a choice away (the seat got cover, the standin got
  // booked): fall back to "nothing chosen" instead of submitting it.
  const cover = covers.find((c) => c.value === coverPick) ?? null;
  const matching = standinPickerGroups(matches, cover);
  const volunteers = matches.filter((s) => s.offered && !s.blocked);
  const standins = group === "offered"
    ? volunteers
    : (group === "book" || group === "ask") && cover
      ? matching[group]
      : matches;
  // Never silently turn a withdrawn offer into a manual booking when a
  // refresh changes the pool. A new kickoff remounts this form entirely.
  const standin =
    standins.find(
      (s) => s.userId === standinPick?.userId &&
        s.offered === standinPick.offered && !s.blocked,
    ) ?? null;
  const groups = standinPickerGroups(standins, cover);
  const available = standins.length - groups.blocked.length;
  const filtered = !!term || !!position || group !== "all";
  // Keep a long pool searchable without making captains open a native menu
  // for one or two volunteers or the last few matches in a narrow search.
  const suggestions = filtered && available <= 4
    ? [...groups.unsorted, ...groups.book, ...groups.ask]
    : standins.filter((s) => s.offered && !s.blocked).slice(0, 4);
  const reset = () => {
    setSearch("");
    setPosition("");
    setGroup("all");
    setStandinPick(null);
  };
  const outcome =
    cover && standin ? standinPickOutcome(standin.mmr, cover) : null;
  const option = (s: StandinPickerStandinOption) => (
    <option key={s.userId} value={s.userId} disabled={!!s.blocked}>
      {s.blocked
        ? `${s.name} (${s.blocked})`
        : `${s.offered ? "✋ " : ""}${s.name} · ${s.detail}${
            s.offered ? " · said they can play" : ""
          }`}
    </option>
  );

  return (
    <div className="space-y-3">
      {standin?.offered ? (
        <input type="hidden" name="offerRevision" value={scheduleRevision} />
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5 sm:col-span-2">
          <label htmlFor={`${id}-cover`} className={LABEL}>
            Player they cover
          </label>
          <select
            id={`${id}-cover`}
            name="replacingUserId"
            required
            value={cover?.value ?? ""}
            onChange={(e) => {
              setCoverPick(e.target.value);
              if (cover && e.target.value !== cover.value) {
                setStandinPick(null);
                if (group === "book" || group === "ask") setGroup("all");
              }
            }}
            className={SELECT}
          >
            <option value="" disabled>
              Choose a player…
            </option>
            {covers.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          {cover ? (
            <p className="text-sm text-muted [overflow-wrap:anywhere]">
              {cover.positions.length ? `Pos ${cover.positions.join("/")} · ` : ""}
              {cover.baselineMmr ? (
                <>Book directly up to <strong className="text-fg">{standinMmrLabel(cover.baselineMmr + STANDIN_MMR_ALLOWANCE)}</strong>
                  {cover.lowerOutName ? ` based on ${cover.lowerOutName}’s MMR` : ""}.</>
              ) : "Seat MMR unknown. Every pick needs approval."}
              {!cover.needsCover ? ` ${cover.name} hasn’t marked themselves out.` : ""}
            </p>
          ) : null}
        </div>
        {pool.length > 1 || filtered ? (
          <div className="min-w-0 space-y-2 sm:col-span-2">
            <details className="rounded-lg border border-line px-3">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-info [overflow-wrap:anywhere]">
                Filter standins{term || position
                  ? ` · ${[search.trim(), DOTA_ROLES.find(r => r.key === position)?.short].filter(Boolean).join(" · ")}`
                  : " by name or position"}
              </summary>
              <div className="grid grid-cols-1 gap-2 pb-3 sm:grid-cols-2">
                <label className="min-w-0 space-y-1">
                  <span className={LABEL}>Standin name</span>
                  <input
                    type="search"
                    placeholder="Find a player…"
                    value={search}
                    className={SELECT}
                    onKeyDown={(event) => {
                      // Enter in a search box should never submit a booking.
                      if (event.key === "Enter") event.preventDefault();
                    }}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setStandinPick(null);
                    }}
                  />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className={LABEL}>Signup position</span>
                  <select
                    value={position}
                    className={SELECT}
                    onChange={(event) => {
                      setPosition(event.target.value);
                      setStandinPick(null);
                    }}
                  >
                    <option value="">Any position</option>
                    {DOTA_ROLES.map((role) => (
                      <option key={role.key} value={role.key}>{role.short} · {role.label}</option>
                    ))}
                  </select>
                </label>
                {cover && cover.positions.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs sm:col-span-2">
                    <span className="text-muted [overflow-wrap:anywhere]">{cover.name}’s signup positions</span>
                    {cover.positions.map((key) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={position === key}
                        className="min-h-10 rounded-md border border-line px-3 text-info aria-pressed:border-accent aria-pressed:text-accent"
                        onClick={() => {
                          setPosition(position === key ? "" : key);
                          setStandinPick(null);
                        }}
                      >
                        Pos {key}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </details>
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs">
              {([
                ["offered", "Volunteers", volunteers.length],
                ["all", "All", matches.length - matching.blocked.length],
                ["book", "Direct", matching.book.length],
                ["ask", "Approval", matching.ask.length],
              ] as const).map(([key, label, count]) => (
                (key === "book" || key === "ask") && !cover ? null :
                key === "offered" && group !== key && !pool.some((s) => s.offered && !s.blocked) ? null :
                <button
                  type="button"
                  key={key}
                  aria-pressed={group === key}
                  disabled={!count && key !== "all" && group !== key}
                  className={cn(
                    "min-h-10 rounded-lg border px-2 font-medium tabular-nums disabled:cursor-not-allowed disabled:opacity-60",
                    group === key ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg",
                  )}
                  onClick={() => {
                    if (key === group) return;
                    setGroup(key);
                    setStandinPick(null);
                  }}
                >
                  {label} · {count}
                </button>
              ))}
              {filtered ? (
                <button
                  type="button"
                  className="min-h-10 px-1 text-info hover:underline"
                  onClick={reset}
                >
                  Clear filters
                </button>
              ) : null}
            </div>
            <p role="status" className="sr-only">
              {available} eligible {available === 1 ? "standin" : "standins"}
            </p>
          </div>
        ) : null}
        <div className="min-w-0 space-y-1.5 sm:col-span-2">
          <label htmlFor={`${id}-standin`} className={LABEL}>
            Standin to bring in
          </label>
          {suggestions.length ? (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {suggestions.map((s) => (
                <button
                  key={s.userId}
                  type="button"
                  aria-pressed={standin?.userId === s.userId}
                  className="min-w-0 rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-left hover:border-info aria-pressed:border-accent aria-pressed:bg-accent/10"
                  onClick={() => setStandinPick(s)}
                >
                  <span className="block text-sm font-medium [overflow-wrap:anywhere]">
                    {s.name}
                    {s.offered ? <span className="text-success"> · Volunteer</span> : null}
                  </span>
                  <span className="block text-xs text-muted">
                    {s.detail}
                    {cover ? standinPickOutcome(s.mmr, cover).kind === "book" ? " · Direct" : " · Approval" : ""}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <select
            id={`${id}-standin`}
            name="standinUserId"
            required
            value={standin?.userId ?? ""}
            onChange={(e) => setStandinPick(standins.find((s) => s.userId === e.target.value) ?? null)}
            aria-describedby={`${id}-outcome`}
            className={SELECT}
          >
            <option value="" disabled>
              {available ? suggestions.length ? "Choose from the list…" : "Choose a standin…" : "No eligible standins"}
            </option>
            {groups.unsorted.map(option)}
            {groups.book.length > 0 ? (
              <optgroup label="Books straight away">
                {groups.book.map(option)}
              </optgroup>
            ) : null}
            {groups.ask.length > 0 ? (
              <optgroup label={`Needs the ${otherTeamName} captain's OK`}>
                {groups.ask.map(option)}
              </optgroup>
            ) : null}
            {groups.blocked.length > 0 ? (
              <optgroup label="Can't be picked">
                {groups.blocked.map(option)}
              </optgroup>
            ) : null}
          </select>
          {term && groups.blocked.length > 0 && groups.blocked.length <= 4 ? (
            <ul className="space-y-1 text-sm text-muted">
              {groups.blocked.map((s) => (
                <li key={s.userId} className="[overflow-wrap:anywhere]">
                  <strong>{s.name}</strong> · {s.blocked}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div
          id={`${id}-outcome`}
          aria-live="polite"
          className={cn(
            "min-w-[12rem] flex-1 space-y-1.5 text-sm [overflow-wrap:anywhere]",
            outcome ? "rounded-lg border border-line bg-surface-2/40 px-3 py-2" : "text-muted",
          )}
        >
          {!outcome || !standin || !cover ? (
            !available ? "No eligible standins. Try clearing a filter."
              : standinPick && !standin ? "Your previous pick is no longer available. Choose again."
              : cover ? "Now choose a standin."
              : "Choose who needs cover, then a standin."
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <strong>
                  <PlayerLink userId={standin.userId} className="text-info underline-offset-2">
                    {standin.name}
                  </PlayerLink>{" "}
                  for {cover.name}
                </strong>
                {standin.discordName ? (
                  <DiscordTag name={standin.discordName} verified={standin.discordLinked} />
                ) : null}
              </div>
              <p className="text-xs text-muted">{standin.detail}</p>
              {standin.offered ? (
                <p className="text-success">Volunteered for this kickoff.</p>
              ) : (
                <p className="text-accent">No offer for this kickoff. Check availability first.</p>
              )}
              {outcome.kind === "book" ? (
                <p>Books straight away. {standin.discordLinked
                  ? "Only the standin can get a Discord ping."
                  : "No linked Discord. Contact them directly."}</p>
              ) : (
                <p>
                  Needs the {otherTeamName} captain&apos;s OK first, since{" "}
                  {outcome.reason}. Only that captain can get a Discord ping.
                </p>
              )}
            </>
          )}
        </div>
        <SubmitButton
          variant={outcome?.kind === "ask" ? "secondary" : "accent"}
          size="sm"
          className="min-h-11 w-full sm:w-auto"
          disabled={!outcome}
        >
          {outcome?.kind === "ask" ? "Ask the other captain" : "Assign standin"}
        </SubmitButton>
      </div>
    </div>
  );
}
