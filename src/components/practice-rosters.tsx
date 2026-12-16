"use client";

import { useRef, useState } from "react";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui";
import { practiceFit, type PracticeFit } from "@/lib/practice-fit";
import { styles, type PracticeRoster } from "@/lib/practice-types";
import { DOTA_ROLES } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { LEAGUE_LOCALE } from "@/lib/zoned-time";

type Props = { teams: PracticeRoster[]; teamSize: number; humanId: string; done: boolean };
const numbers = new Intl.NumberFormat(LEAGUE_LOCALE, { maximumFractionDigits: 1 });
const format = (value: number | null) => value === null ? "—" : numbers.format(value);

function fitHint(fit: PracticeFit, done: boolean) {
  const { covered, target, vacancies, nextRoles, missing, unmatched } = fit;
  if (done && vacancies) {
    return `Short by ${vacancies} ${vacancies === 1 ? "player" : "players"}. Review the last few sales or plan for stand-ins.`;
  }
  if (covered === target) {
    return vacancies ? "All five positions fit. Use the remaining seats for backup options." :
      "Each position in the lineup fits a different player’s listed roles.";
  }
  if (!covered) return "No positions listed yet. Confirm preferences before planning lanes.";
  if (nextRoles.length) {
    const targets = DOTA_ROLES.filter(role => nextRoles.includes(role.key)).map(r => r.label);
    const swap = nextRoles.length > missing.length;
    return "Look for " + targets.join(" · ") + ". " +
      (swap ? "A flex player can move to make room." : "These positions have no listed cover.");
  }
  if (unmatched.some(m => !m.roles.length)) {
    return "Some players have no listed roles. Check their positions before moving someone off role.";
  }
  return "Some role preferences overlap. Try a different buy or agree on a position swap.";
}

function Lineup({ fit, own, done }: { fit: PracticeFit; own: boolean; done: boolean }) {
  const { team, size, covered, vacancies, ceiling, spent, average, known, perPurchase, perSeat } = fit;
  const summary = [
    ["Players", `${size}/${size + vacancies}`],
    ["Positions filled", `${covered}/${fit.target}`],
    ["Avg MMR", format(average)],
    ["Spent", format(spent)],
    ["Left", format(team.remaining)],
    done || !vacancies ? ["Avg paid", format(perPurchase)] : ["Max bid", format(ceiling)],
  ];
  return (
    <article data-practice-detail={team.id} className={cn(
      "min-w-0 space-y-3 rounded-xl border bg-bg/40 p-3",
      own ? "border-accent/45" : "border-line",
    )}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 font-semibold">{team.name}</h3>
        <Badge tone={own ? "accent" : "neutral"}>{own ? "Your team" : styles[team.style]}</Badge>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {summary.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1.5 text-xs leading-relaxed text-muted">
        <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div className={cn("h-full rounded-full", own ? "bg-accent" : "bg-info")}
            style={{ width: (team.budget ? 100 * spent / team.budget : 0) + "%" }} />
        </div>
        <p>{format(spent)} of {format(team.budget)} gold spent
          {!done && perSeat !== null && <> · {format(perSeat)} per open seat</>}
        </p>
        {known < size && <p>MMR available for {known} of {size} players.</p>}
      </div>
      <ul className="divide-y divide-line-soft border-y border-line-soft text-sm">
        {[
          ...fit.assignments.filter(a => a.member).map(a => ({ member: a.member!, position: a.role })),
          ...fit.unmatched.map(member => ({ member, position: null })),
        ].map(({ member: { player, price, roles }, position }) => {
          const captain = player.id === team.captain.id;
          return (
            <li key={player.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2">
              <div className="min-w-0 flex-1 basis-28">
                <div className="font-medium">{player.name}{captain && <span className="text-muted"> · Captain</span>}</div>
                <div className="text-xs text-muted">
                  {position ? position.short + " · " + position.label : "Unassigned"}
                  {roles.length > (position ? 1 : 0) && " · Lists " + roles.join(", ")}
                  {!roles.length && " · No roles listed"}
                </div>
              </div>
              <div className="text-right text-xs tabular-nums">
                {!captain && <div>{format(price)} gold</div>}
                <div className="text-muted">{player.mmr && player.mmr > 0 ? format(player.mmr) + " MMR" : "MMR unknown"}</div>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="space-y-1 text-sm leading-relaxed" data-practice-fit={team.id}>
        {covered > 0 && covered < fit.target && fit.missing.length > 0 && (
          <p className="font-medium">Unlisted · {fit.missing.map(r => r.label).join(", ")}</p>
        )}
        <p className="text-muted">{fitHint(fit, done)}</p>
      </div>
    </article>
  );
}

function comparison(mine: PracticeFit, other: PracticeFit, done: boolean) {
  if (!done && mine.ceiling && other.ceiling) {
    const gap = mine.ceiling - other.ceiling;
    if (!gap) return `Both teams can bid up to ${format(mine.ceiling)} gold. If either bids that amount, the other can’t raise.`;
    return gap > 0
      ? `Your maximum bid is ${format(gap)} gold higher. This team can’t match a bid above ${format(other.ceiling)}.`
      : `Their maximum bid is ${format(-gap)} gold higher. Keep a backup player in mind.`;
  }
  if (mine.perPurchase !== null && other.perPurchase !== null) {
    return `Average gold per purchase · You ${format(mine.perPurchase)} · ${other.team.name} ${format(other.perPurchase)}. Captains are excluded.`;
  }
  return "Compare each lineup by the number of different players who can fill their listed positions.";
}

export function PracticeRosters({ teams, teamSize, humanId, done }: Props) {
  const [selected, setSelected] = useState("");
  const picker = useRef<HTMLSelectElement>(null);
  const fits = teams.map(team => practiceFit(team, teamSize));
  const mine = fits.find(f => f.team.id === humanId);
  if (!mine) return null;
  const rivals = fits.filter(f => f !== mine);
  const other = rivals.find(f => f.team.id === selected) ?? rivals[0];
  return (
    <Card data-practice-rosters="" className="@container min-w-0 [overflow-wrap:anywhere]">
      <CardHeader headingLevel={2} title={done ? "Final roster comparison" : "Compare rosters"}
        subtitle="Suggested positions use each player once. Gold reflects completed purchases."
        action={other && (
          <label className="min-w-0 max-w-full flex-1 basis-48 text-xs text-muted scroll-mt-28">
            Compare with
            <select ref={picker} data-practice-compare="" value={other.team.id}
              onChange={event => setSelected(event.currentTarget.value)}
              className="mt-1 block min-h-11 scroll-mt-28 w-full min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base text-fg">
              {rivals.map(f => <option key={f.team.id} value={f.team.id}>{f.team.name}</option>)}
            </select>
          </label>
        )} />
      <CardBody className="space-y-3">
        {other && <p className="text-sm leading-relaxed" aria-live="polite">{comparison(mine, other, done)}</p>}
        <div className={cn("grid gap-3", other && "@2xl:grid-cols-2")}>
          <Lineup fit={mine} own done={done} />
          {other && <Lineup fit={other} own={false} done={done} />}
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">All teams</h3>
          <div className="grid gap-2 @lg:grid-cols-2 @4xl:grid-cols-3">
            {fits.map(f => {
              const own = f === mine;
              const content = (
                <>
                  <span className="block text-sm font-medium">{f.team.name}
                    {own && " · You"}{f === other && " · Comparing"}
                  </span>
                  <span className="block text-xs text-muted">
                    {f.size}/{teamSize} players · {f.covered}/{f.target} positions · {format(f.team.remaining)} gold left
                    {!done && f.vacancies > 0 && " · Max " + format(f.ceiling)}
                    {done && f.average !== null && " · Avg " + format(f.average) + " MMR"}
                  </span>
                </>
              );
              const className = "min-h-11 min-w-0 rounded-lg border p-2 text-left tabular-nums";
              return own ? (
                <div key={f.team.id} data-practice-roster={f.team.id}
                  className={cn(className, "border-accent/45")}>{content}</div>
              ) : (
                <button key={f.team.id} type="button" data-practice-roster={f.team.id}
                  className={cn(className, "hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent",
                    f === other ? "border-info bg-surface-2" : "border-line")}
                  aria-pressed={f === other}
                  onClick={() => { setSelected(f.team.id); picker.current?.focus(); }}>
                  <span className="sr-only">Compare with </span>{content}
                </button>
              );
            })}
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
