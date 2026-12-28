import {
  carriedSeasonSettings,
  carriedSettingsLine,
  nextSeasonName,
  type CarriedSeasonSettings,
} from "@/lib/season-handoff";
import {
  createSeason,
  archiveCompletedSeasonAction,
  setNextSeasonDate,
  clearNextSeasonDate,
} from "@/app/actions/admin-season";
import { formatLeagueTime } from "@/lib/zoned-time";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { getWebhookUrl } from "@/lib/discord";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { LocalDatetimeField } from "@/components/local-datetime-field";
import { cn } from "@/lib/utils";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, CardBody, CardHeader } from "@/components/ui";
import { Field, inputCls } from "@/components/admin/admin-fields";
import type { Season } from "@/components/admin/season-admin-data";

/**
 * The season handoff once a champion is crowned, and the new-season form in
 * the offseason: the first card on the page in both states. One titled form
 * with the one button. Archiving without opening the next season is no longer
 * a peer choice: staying in Season complete keeps the champion and bracket on
 * the home page, while the offseason turns them into empty pages. It stays
 * reachable, folded, because reactivating an older season needs no active
 * season.
 */
export async function OpenNextSeason({
  season,
  previous,
  championName,
  nextSignupsAtMs,
}: {
  /** The crowned active season; null in the offseason. */
  season: Season | null;
  /** The season the new one follows (carried settings); null for the first. */
  previous: (CarriedSeasonSettings & { name: string }) | null;
  championName: string | null;
  /** The next season's planned signup date Home shows; null for none. */
  nextSignupsAtMs: number | null;
}) {
  const nextName = nextSeasonName(previous?.name ?? null);
  const discord = discordMutationsAllowed() && !!(await getWebhookUrl());
  const countdown = {
    expectedActiveSeasonId: season?.id ?? "",
    expectedDate: String(nextSignupsAtMs ?? ""),
  };
  return (
    <Card
      id="adm-new-season"
      tone="feature"
      className="scroll-mt-40 lg:scroll-mt-56"
    >
      <CardHeader
        headingLevel={2}
        title={season ? "Season handoff" : "Open a new season"}
        subtitle={
          season
            ? `${championName ? `${championName} won ${season.name}. ` : ""}The league stays in Complete, with the champion on the home page, until you open the next season.`
            : previous
              ? "The league is in the offseason. Archived seasons remain public; open the next season when signups should begin."
              : "No active season yet. Open the first one to start signups."
        }
      />
      <CardBody className="space-y-5">
        <ActionForm
          action={createSeason}
          className="space-y-3 [overflow-wrap:anywhere]"
          hidden={{ expectedActiveSeasonId: season?.id ?? "" }}
        >
          <h3 className="text-base font-semibold text-fg">
            {nextName
              ? `Open ${nextName} signups`
              : "Open the next season's signups"}
          </h3>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-line bg-surface-2/50 p-3">
              <dt className="mb-1 font-semibold text-fg">
                {previous
                  ? `Carried over from ${previous.name}`
                  : "Starting settings"}
              </dt>
              <dd className="text-muted">
                {carriedSettingsLine(carriedSeasonSettings(previous))}. You can
                edit these after opening.
              </dd>
            </div>
            <div className="rounded-lg border border-line bg-surface-2/50 p-3">
              <dt className="mb-1 font-semibold text-fg">
                Fresh signups, draft and schedule
              </dt>
              <dd className="text-muted">
                Players can sign up immediately.{" "}
                {season &&
                  `${season.name} moves to Seasons & champions with its champion, results and rosters. News pinned before the final is unpinned.`}
              </dd>
            </div>
          </dl>
          <Field label="New season name" htmlFor="newSeasonName">
            <input
              id="newSeasonName"
              name="name"
              required
              maxLength={60}
              defaultValue={nextName}
              placeholder="Season 1"
              className={cn(inputCls, "sm:max-w-sm")}
            />
          </Field>
          {discord ? (
            <fieldset className="flex flex-wrap gap-x-4 text-sm">
              <legend className="font-medium">Signup announcement</legend>
              <label className="flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="signupNotice"
                  defaultChecked
                  value="announce"
                />
                One Discord post · no mentions
              </label>
              <label className="flex min-h-11 cursor-pointer items-center gap-2">
                <input type="radio" name="signupNotice" value="quiet" />
                Site only
              </label>
            </fieldset>
          ) : (
            <p className="text-sm text-muted">
              <input type="hidden" name="signupNotice" value="quiet" />
              Site only · Discord posting is off.
            </p>
          )}
          <SubmitButton
            variant="accent"
            confirm={
              season
                ? `Archive completed ${season.name} and open a new signup season? All history remains available.`
                : "Open this season's signup window now?"
            }
          >
            Open signups
          </SubmitButton>
        </ActionForm>
        {season ? (
          <div className="space-y-3 border-t border-line-soft pt-4">
            <h3 className="text-base font-semibold text-fg">
              Next season&rsquo;s date · Home countdown
            </h3>
            <p className="text-sm text-muted">
              Set a public countdown on Home without a Discord post. You still
              need to press Open signups when the time comes.
            </p>
            <ActionForm
              action={setNextSeasonDate}
              hidden={countdown}
              className="flex flex-wrap items-end gap-2"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor="nextSignupsAt" className="text-xs text-muted">
                  Signups open
                </label>
                <LocalDatetimeField
                  id="nextSignupsAt"
                  name="nextSignupsAt"
                  tsName="nextSignupsAtTs"
                  required
                  defaultTs={nextSignupsAtMs}
                  timeZone={LEAGUE_CONFIG.timeZone}
                  className="h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2/50 px-2 text-base text-fg sm:text-sm"
                />
              </div>
              <SubmitButton variant="secondary" size="sm">
                {nextSignupsAtMs != null ? "Update date" : "Set date"}
              </SubmitButton>
            </ActionForm>
            {nextSignupsAtMs != null ? (
              <ActionForm
                action={clearNextSeasonDate}
                hidden={countdown}
                className="flex flex-wrap items-center gap-2 text-xs text-muted"
              >
                <span>
                  Home shows {formatLeagueTime(new Date(nextSignupsAtMs))}.
                </span>
                <SubmitButton
                  variant="ghost"
                  size="sm"
                  confirm="Remove the signup countdown from Home? Players will see Coming soon."
                >
                  Clear date
                </SubmitButton>
              </ActionForm>
            ) : null}
          </div>
        ) : null}
        {season ? (
          <details className="rounded-lg border border-line bg-surface-2/40 px-4 py-2 text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium text-fg">
              Archive without opening the next season
            </summary>
            <div className="space-y-3 pb-2">
              <p className="text-muted">
                Use this only to reactivate an older season from Seasons & champions,
                which needs the league to have no active season. Archiving takes
                the league out of Complete: the home page swaps the champion
                card and bracket for an offseason notice that still names the
                champion as the defending champion, and nobody can sign up until
                you open the next season here. Results, the champion, rosters
                and records stay public under Seasons & champions. For a long break,
                stay in Complete and pin a League news post instead.
              </p>
              <ActionForm
                action={archiveCompletedSeasonAction}
                hidden={{ expectedActiveSeasonId: season.id }}
              >
                <SubmitButton
                  variant="secondary"
                  confirm={`Archive ${season.name} and enter the offseason? No league history is deleted, but active-season signup and match tools will close until another season is opened.`}
                >
                  Archive and enter offseason
                </SubmitButton>
              </ActionForm>
            </div>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}
