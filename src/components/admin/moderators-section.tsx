import Link from "@/components/app-link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import {
  addModeratorAction,
  removeModeratorAction,
} from "@/app/actions/admin-moderators";
import { AdminSection } from "@/components/admin/admin-section";
import { LocalTime } from "@/components/local-time";
import { Avatar, CardBody, PlayerLink, buttonClasses, textLink } from "@/components/ui";
import { adminHref } from "@/lib/admin-tabs";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { findModeratorCandidates, loadModerators } from "@/lib/moderator-service";

/**
 * Who the moderators are, and adding or removing one (Tim, 2027-01-01). Each
 * site has its own. `search` is the page's ?mod=.
 */
export async function ModeratorsSection({ search }: { search: string | null }) {
  const [moderators, found] = await Promise.all([
    loadModerators(),
    search ? findModeratorCandidates(search) : null,
  ]);
  const home = adminHref("adm-moderators");
  return (
    <AdminSection
      id="adm-moderators"
      title={`Moderators (${moderators.length})`}
      subtitle="People who can run day-to-day moderation from their own page, without the admin pages."
      defaultOpen={search !== null}
    >
      <CardBody className="space-y-4">
        <p className="text-sm text-muted">
          They can answer medal, smurf and standin requests, manage signups and
          rosters, edit teams and captains, set live MMR, and ban players. They
          can&apos;t touch the season, schedule, results, draft, news or Discord, or
          act on themselves, their own team, an admin or another moderator.{" "}
          <Link href="/mod" className={textLink()}>
            See the moderator page
          </Link>
          {" or "}
          <Link href="/admin/activity?topic=moderators" className={textLink()}>
            what they&apos;ve done
          </Link>
          .
        </p>
        {moderators.length === 0 ? (
          <p className="text-sm text-muted">No moderators yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {moderators.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center gap-3 py-2">
                <Avatar name={m.name} src={m.avatar} size={28} />
                <div className="min-w-0 flex-1 text-sm">
                  <PlayerLink userId={m.id} className="font-medium">{m.name}</PlayerLink>
                  <p className="text-xs text-muted">
                    Since{" "}
                    <LocalTime
                      ts={m.moderatorAt!.getTime()}
                      variant="short"
                      initial={formatLeagueMatchTime(m.moderatorAt!, "short")}
                    />
                    {m.discordId ? "" : " · no Discord link, so the bot can't message them"}
                  </p>
                </div>
                <ActionForm action={removeModeratorAction} hidden={{ userId: m.id }}>
                  <SubmitButton
                    variant="secondary"
                    size="sm"
                    className="min-h-11 sm:min-h-9"
                    confirm={`Remove ${m.name} as a moderator? They lose the moderator page on their next click. What they already did stays.`}
                  >
                    Remove
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
        <form method="get" action={home} role="search" className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-56 space-y-1 text-sm">
            <span>Add a moderator</span>
            <input
              name="mod"
              type="search"
              defaultValue={search ?? ""}
              maxLength={100}
              placeholder="Name or Discord name"
              className="min-h-11 w-full rounded-lg border border-line bg-surface-2 px-3 text-base sm:text-sm"
            />
          </label>
          <button type="submit" className={buttonClasses("secondary", "md")}>
            Search
          </button>
        </form>
        {found === null ? null : found.length === 0 ? (
          <p className="text-sm text-muted">
            Nobody matches. They need to have signed in to this site at least once.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {found.map((u) => (
              <li key={u.id} className="flex min-w-0 items-center gap-3 py-2 text-sm">
                <Avatar name={u.name} src={u.avatar} size={28} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <PlayerLink userId={u.id} className="font-medium">{u.name}</PlayerLink>
                  {u.discordName ? (
                    <span className="block text-xs text-muted">{u.discordName}</span>
                  ) : null}
                </span>
                <ActionForm action={addModeratorAction} hidden={{ userId: u.id }}>
                  <SubmitButton
                    variant="secondary"
                    size="sm"
                    className="min-h-11 sm:min-h-9"
                    confirm={`Make ${u.name} a moderator? They get the moderator page at once.`}
                  >
                    Make moderator
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </AdminSection>
  );
}
