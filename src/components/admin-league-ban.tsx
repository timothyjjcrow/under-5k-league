import { banFromLeague, liftBanFromLeague } from "@/app/actions/league-bans";
import { INHOUSE_BAN_LENGTHS, INHOUSE_BAN_REASON_MAX } from "@/lib/inhouse-ban";
import { LEAGUE_BAN_LENGTHS, type LeagueBanTimes } from "@/lib/league-ban";
import type { LeagueBanRow } from "@/lib/league-ban-service";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { ActionForm, SubmitButton } from "./action-form";
import { LocalTime } from "./local-time";
import { Avatar, Badge, Card, CardBody, CardHeader, PlayerLink } from "./ui";

// League bans, for admins (People, Inhouse) and moderators (/mod): the ban
// form on a player's row and the list with Lift. The writes are
// actions/league-bans.ts over league-ban-service.ts.

const fieldClass =
  "min-h-11 w-full rounded-md border border-line bg-surface-2 px-2 text-base sm:min-h-9 sm:text-sm";

/** "for this season", "until <their clock>" or "permanently". */
function BanLength({ ban }: { ban: Pick<LeagueBanTimes, "endsAt" | "seasonId"> }) {
  if (ban.seasonId) return <>for this season</>;
  if (!ban.endsAt) return <>permanently</>;
  return (
    <>
      {"until "}
      <LocalTime
        ts={ban.endsAt.getTime()}
        variant="full"
        initial={formatLeagueMatchTime(ban.endsAt, "full")}
      />
    </>
  );
}

/** The badge on a banned player's row. */
export function LeagueBanBadge({ ban }: { ban: Pick<LeagueBanTimes, "endsAt" | "seasonId"> }) {
  return (
    <Badge tone="danger">
      banned from the league <BanLength ban={ban} />
    </Badge>
  );
}

/**
 * The league ban form under one player. A ban for a banned player replaces
 * the running one, so the same form changes its length or reason.
 */
export function LeagueBanEditor({
  userId,
  name,
  banned = null,
  seasonOpen,
  teamName = null,
}: {
  userId: string;
  name: string;
  /** Their running ban, if any. */
  banned?: (Pick<LeagueBanTimes, "endsAt" | "seasonId"> & { reason: string }) | null;
  /** An unfinished season is running, so "This season" means something. */
  seasonOpen: boolean;
  /** The team they come off, when the page knows it. */
  teamName?: string | null;
}) {
  return (
    <details data-league-ban-editor={userId}>
      <summary className="min-h-11 cursor-pointer content-center text-xs text-muted hover:text-fg sm:min-h-8">
        {banned ? "Change the league ban" : "Ban from the league"}
      </summary>
      <ActionForm
        action={banFromLeague}
        className="mt-1 space-y-3 rounded-lg bg-surface-2/40 p-3"
        hidden={{ userId }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="min-w-0 space-y-1 text-xs text-muted">
            <span>Length</span>
            <select
              name="length"
              defaultValue={seasonOpen ? "season" : "6m"}
              aria-label={`League ban length for ${name}`}
              className={fieldClass}
            >
              {LEAGUE_BAN_LENGTHS.filter((l) => seasonOpen || l.key !== "season").map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0 space-y-1 text-xs text-muted sm:col-span-2">
            <span>Reason (the player sees it)</span>
            <input
              name="reason"
              type="text"
              required
              maxLength={INHOUSE_BAN_REASON_MAX}
              defaultValue={banned?.reason ?? ""}
              placeholder="e.g. Abusing teammates"
              aria-label={`League ban reason for ${name}`}
              className={fieldClass}
            />
          </label>
          <label className="min-w-0 space-y-1 text-xs text-muted">
            <span>Inhouses too?</span>
            <select
              name="inhouse"
              defaultValue=""
              aria-label={`Also ban ${name} from inhouses`}
              className={fieldClass}
            >
              <option value="">No, league only</option>
              {INHOUSE_BAN_LENGTHS.map((l) => (
                <option key={l.key} value={l.key}>
                  {`Yes, ${l.label.toLowerCase()}`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-xs text-muted">
          {teamName ? `They come off ${teamName}. ` : ""}
          They can&apos;t sign up, be signed or stand in until the ban ends.
          Standin games they haven&apos;t played are cancelled, and those
          captains are told on Discord. The ban itself isn&apos;t announced.
          {banned ? " This replaces their running ban, from now." : ""}
        </p>
        <SubmitButton
          variant="danger"
          size="sm"
          className="min-h-11 sm:min-h-9"
          confirm={
            banned
              ? `Replace ${name}'s league ban with this one?`
              : `Ban ${name} from the league?${teamName ? ` They come off ${teamName}. Lifting the ban later doesn't give the seat back.` : ""}`
          }
        >
          {banned ? "Replace the ban" : "Ban from the league"}
        </SubmitButton>
      </ActionForm>
    </details>
  );
}

/** Running league bans, each with Lift, and the ones that ended. */
export function LeagueBansCard({
  rows,
  viewerId,
  where,
}: {
  rows: LeagueBanRow[];
  /** Nobody lifts their own ban from a moderator's page. */
  viewerId?: string;
  /** Where on this page a player is banned from. */
  where: string;
}) {
  const running = rows.filter((r) => r.active);
  const ended = rows.filter((r) => !r.active).slice(0, 10);
  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="League bans"
        subtitle={`A banned player can't sign up, be signed or stand in. ${where}`}
      />
      <CardBody className="space-y-4">
        {running.length === 0 ? (
          <p className="text-sm text-muted">Nobody is banned from the league.</p>
        ) : (
          <ul className="divide-y divide-line">
            {running.map((ban) => (
              <li
                key={ban.id}
                data-league-ban={ban.id}
                className="flex min-w-0 items-start gap-3 py-3 first:pt-0 last:pb-0"
              >
                <Avatar name={ban.user.name} src={ban.user.avatar} size={32} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <PlayerLink userId={ban.userId} className="min-w-6 max-w-full truncate font-medium">
                      {ban.user.name}
                    </PlayerLink>
                    <span className="text-xs text-muted">
                      banned <BanLength ban={ban} />
                    </span>
                  </div>
                  <p className="text-sm [overflow-wrap:anywhere]">{ban.reason}</p>
                  <p className="text-xs text-muted">{`By ${ban.bannedByName}.`}</p>
                </div>
                {ban.userId === viewerId ? null : (
                  <ActionForm action={liftBanFromLeague} hidden={{ banId: ban.id }}>
                    <SubmitButton
                      variant="secondary"
                      size="sm"
                      className="min-h-11 sm:min-h-9"
                      confirm={`Lift ${ban.user.name}'s league ban? They can sign up again. It doesn't give a team seat back.`}
                    >
                      Lift ban
                    </SubmitButton>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
        {ended.length > 0 ? (
          <details>
            <summary className="min-h-11 cursor-pointer content-center text-xs text-muted hover:text-fg sm:min-h-8">
              {`Ended bans (latest ${ended.length})`}
            </summary>
            <ul className="space-y-2 text-xs text-muted">
              {ended.map((ban) => (
                <li key={ban.id} className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-medium text-fg">{ban.user.name}</span>
                  {` · ${ban.reason} · by ${ban.bannedByName}`}
                  {ban.liftedAt
                    ? ` · lifted${ban.liftedByName ? ` by ${ban.liftedByName}` : ""}`
                    : ban.season
                      ? ` · was for ${ban.season.name}`
                      : " · ran its length"}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}
