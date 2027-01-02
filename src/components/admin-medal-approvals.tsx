import { ActionForm, SubmitButton } from "@/components/action-form";
import { SignupApproval } from "./admin/signup-approval";
import { LocalTime } from "@/components/local-time";
import { Badge, CardBody, PlayerLink, RankMedal } from "@/components/ui";
import {
  approveMedalApproval,
  declineMedalApproval,
  removeMedalApprovalAction,
} from "@/app/actions/admin-medal-approvals";
import {
  APPROVAL_REASON,
  HARD_MMR_CEILING,
  MEDAL_APPROVAL_STATUS,
} from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { MEDAL_APPROVAL_MMR_MAX } from "@/lib/medal-approval";
import type { MedalApprovalAdminRow } from "@/lib/medal-approval-service";
import { rankMedalName } from "@/lib/rank";
import { pageLimit, type StaffScope } from "@/lib/staff-permissions";

const MMR_FORMAT = new Intl.NumberFormat("en-US");

function When({ at }: { at: Date }) {
  return (
    <LocalTime
      ts={at.getTime()}
      variant="short"
      initial={formatLeagueMatchTime(at, "short")}
    />
  );
}

/** Approve at an MMR: the number starts at the medal's floor, or for a
 *  smurf check where their ranked lobbies put them (row.suggestedMmr). */
function ApproveForm({ row }: { row: MedalApprovalAdminRow }) {
  const start = row.suggestedMmr;
  const boxId = `medal-approval-mmr-${row.id}`;
  return (
    <ActionForm
      action={approveMedalApproval}
      hidden={{ approvalId: row.id, status: row.status }}
      className="flex flex-wrap items-end gap-2"
    >
      <SignupApproval
        key={`${row.id}-${start}`}
        id={boxId}
        name={row.user.name}
        start={start}
        max={MEDAL_APPROVAL_MMR_MAX}
      />
    </ActionForm>
  );
}

function RemoveForm({ row }: { row: MedalApprovalAdminRow }) {
  const approved = row.status === MEDAL_APPROVAL_STATUS.APPROVED;
  return (
    <ActionForm
      action={removeMedalApprovalAction}
      hidden={{ approvalId: row.id, status: row.status }}
    >
      <SubmitButton
        size="sm"
        variant="ghost"
        confirm={
          approved
            ? `Remove ${row.user.name}'s approval? The medal limit and the smurf check judge them again at signup and when they join inhouses. A signup or queue spot they already have stays.`
            : `Remove ${row.user.name}'s request? They can ask again.`
        }
      >
        {approved ? "Remove approval" : "Remove request"}
      </SubmitButton>
    </ActionForm>
  );
}

/**
 * /admin's Medal limit and smurf checks (medal-approval.ts, smurf-check.ts):
 * every request from a player over the medal line or flagged by the smurf
 * check, pending first. Pending: approve at an MMR or decline. Declined:
 * still approvable. Approved: the number and who set it. Every row can be
 * removed.
 */
export function AdminMedalApprovals({ rows, scope }: {
  rows: MedalApprovalAdminRow[];
  /** A moderator's limits. */
  scope?: StaffScope;
}) {
  const pending = rows.filter(row => row.status === MEDAL_APPROVAL_STATUS.PENDING).length;
  const approved = rows.filter(row => row.status === MEDAL_APPROVAL_STATUS.APPROVED).length;
  return (
    <CardBody className="space-y-3">
      {rows.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <Badge tone={pending ? "accent" : undefined}>{pending} waiting</Badge>
            <Badge tone="success">{approved} approved</Badge>
            <Badge>{rows.length - pending - approved} declined</Badge>
          </div>
          <p className="text-sm text-muted">
            Approving or declining can send the player a private Discord message if linked.
            Removing a request or approval sends nothing.
          </p>
        </>
      ) : null}
      <details className="space-y-2 text-sm leading-relaxed text-muted">
        <summary className="min-h-11 cursor-pointer content-center font-medium text-info">
          Eligibility and approval rules
        </summary>
        <p>
          Divine 3 or higher, including Immortal, exceeds the league’s {MMR_FORMAT.format(HARD_MMR_CEILING)} MMR
          limit for signups and inhouses. Players can request a review from Settings.
          The bot messages admins and moderators with linked Discord accounts.
        </p>
        <p>
          OpenDota can flag a new signup or first inhouse join for too few games for their medal,
          at least 17 wins in 20 matches or ranked lobbies a full medal higher. Private data alone
          triggers no flag. Clearing a smurf check alone leaves the medal limit in place.
        </p>
        <p>
          The suggested MMR starts at the medal floor or the player’s ranked lobby level.
          Your number applies to new signups and inhouse joins unless a live MMR takes priority.
          Only admins and moderators can change it. A current signup keeps its MMR.
        </p>
      </details>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No requests yet.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const medal = row.user.rankTier ?? row.askedRankTier;
            const limit = pageLimit(scope, { userIds: [row.user.id] });
            return (
              <li
                key={row.id}
                data-testid="medal-approval-row"
                data-person-name={row.user.name}
                data-person-kind="Medal approval"
                tabIndex={-1}
                className="min-w-0 space-y-2 rounded-lg border border-line bg-surface-2/40 p-3"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <RankMedal rankTier={medal} size={20} />
                  <PlayerLink
                    userId={row.user.id}
                    className="min-w-6 truncate font-medium"
                  >
                    {row.user.name}
                  </PlayerLink>
                  <span className="text-xs text-muted">{rankMedalName(medal)}</span>
                  <Badge>
                    {row.reason === APPROVAL_REASON.SMURF ? "Smurf check" : "Medal limit"}
                  </Badge>
                  {row.status === MEDAL_APPROVAL_STATUS.PENDING ? (
                    <Badge tone="accent">Waiting</Badge>
                  ) : row.status === MEDAL_APPROVAL_STATUS.APPROVED ? (
                    <Badge tone="success">Approved</Badge>
                  ) : (
                    <Badge>Declined</Badge>
                  )}
                </div>
                <p className="text-xs text-muted">
                  Asked <When at={row.requestedAt} />
                  {row.status === MEDAL_APPROVAL_STATUS.APPROVED && row.mmr ? (
                    <>
                      {" · approved at "}
                      <span className="tabular-nums text-fg">
                        {MMR_FORMAT.format(row.mmr)}
                      </span>
                      {" MMR"}
                    </>
                  ) : null}
                  {row.status !== MEDAL_APPROVAL_STATUS.PENDING && row.decidedAt ? (
                    <>
                      {` · ${row.status === MEDAL_APPROVAL_STATUS.APPROVED ? "approved" : "declined"} by ${row.decidedByName ?? "an admin"} `}
                      <When at={row.decidedAt} />
                    </>
                  ) : null}
                </p>
                {row.signals.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-5 text-sm">
                    {row.signals.map((signal) => (
                      <li key={signal.key} className="[overflow-wrap:anywhere]">
                        {signal.line.charAt(0).toUpperCase() + signal.line.slice(1)}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {row.note ? (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    &ldquo;{row.note}&rdquo;
                  </p>
                ) : null}
                {limit ? <p className="text-xs text-muted">{limit}</p> : <div className="flex flex-wrap items-end gap-3">
                  {row.status !== MEDAL_APPROVAL_STATUS.APPROVED ? (
                    <ApproveForm row={row} />
                  ) : null}
                  {row.status === MEDAL_APPROVAL_STATUS.PENDING ? (
                    <ActionForm
                      action={declineMedalApproval}
                      hidden={{ approvalId: row.id }}
                    >
                      <SubmitButton
                        size="sm" variant="secondary" className="min-h-11"
                        confirm={`Decline ${row.user.name}’s request? You can still approve it later. A linked player may receive a Discord DM.`}
                      >
                        Decline
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                  <RemoveForm row={row} />
                </div>}
              </li>
            );
          })}
        </ul>
      )}
    </CardBody>
  );
}
