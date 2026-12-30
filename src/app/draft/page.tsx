import { adminHref } from "@/lib/admin-tabs";
import { seasonPageMetadata } from "@/lib/link-preview-metadata";
import Link from "@/components/app-link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getActiveSeason } from "@/lib/season";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSeasonDraftStatus } from "@/lib/queries";
import { DRAFT_STATUS, SEASON_STATUS } from "@/lib/constants";
import {
  DRAFT_DONE_NEEDS_SCHEDULE_TITLE,
  DRAFT_DONE_START_SEASON_TITLE,
} from "@/lib/admin-next-step";
import {
  loadRegularSeasonStep,
  loadStartDraftPreflight,
} from "@/lib/draft-room-admin";
import { DraftRoom } from "@/components/draft-room";
import { Carving } from "@/components/carving/carving";
import carving from "@/components/carving/carving.module.css";
import { draftChannelReady } from "@/lib/draft-notifications";
import { draftScoutWanted } from "@/lib/draft-scout";
import { loadDraftScoutInfo } from "@/lib/draft-scout-service";
import { ActionForm, SubmitButton } from "@/components/action-form";
import {
  StartDraftControl,
  StartDraftForm,
} from "@/components/admin-start-draft";
import { EmptyState, buttonClasses } from "@/components/ui";
import { setSeasonPhase } from "@/app/actions/admin-season";
import {
  pauseDraftAction,
  resumeDraftAction,
  undoLastSaleAction,
  voidCurrentLotAction,
} from "@/app/actions/admin-captains-draft";
import { cn } from "@/lib/utils";
import styles from "./draft.module.css";

// The link preview names the page and the season.
export function generateMetadata() {
  return seasonPageMetadata("draft");
}

function DraftHeader({
  seasonName,
  status,
}: {
  seasonName?: string;
  status?: string | null;
}) {
  const onClock =
    status === DRAFT_STATUS.IN_PROGRESS || status === DRAFT_STATUS.PAUSED;
  // Until the auction starts the room is where people get ready for it.
  const prep = !onClock && status !== DRAFT_STATUS.COMPLETE;
  return (
    <header className={cn("landscape-band", styles.hall)} data-clock={onClock || undefined}>
      <Carving place="draft" />
      <div className={cn(styles.title, carving.shade)}>
        {seasonName && <p title={seasonName}>{seasonName}</p>}
        <h1 className="font-display font-bold tracking-tight">
          {!seasonName ? "Draft" : prep ? "Draft prep" : "Draft room"}
        </h1>
      </div>
    </header>
  );
}

export default async function DraftPage() {
  const season = await getActiveSeason();

  // Gate ONLY on "no active season". A status gate here is a static dead end:
  // the league parks on /draft during SIGNUPS waiting for draft night, and a
  // server-rendered "isn't running" page never learns the admin hit start —
  // the room's own poll handles waiting → live → complete seamlessly.
  if (!season) {
    return (
      <div>
        <DraftHeader />
        <EmptyState
          title="The draft isn't running"
          description="This page opens for the live auction once a season exists."
          action={
            <Link href="/" className={buttonClasses("secondary")}>
              Back to home
            </Link>
          }
        />
      </div>
    );
  }

  // Once the season has left the Draft phase, the draft is history and its
  // home is /teams (rosters, prices and the draft-night recap). A live or
  // paused auction outside Draft is a stranded state an admin must still be
  // able to see, so that one keeps the room.
  if (
    season.status !== SEASON_STATUS.SIGNUPS &&
    season.status !== SEASON_STATUS.DRAFT
  ) {
    const draft = await prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true },
    });
    if (
      draft?.status !== DRAFT_STATUS.IN_PROGRESS &&
      draft?.status !== DRAFT_STATUS.PAUSED
    ) {
      redirect("/teams");
    }
  }

  // Admins get Start draft in the waiting room: the same form, action and
  // confirm as the admin Draft card (see admin-start-draft.tsx),
  // loaded only for them and only while there is something to start. Once
  // the auction is finished, the room offers them the next step instead.
  const user = await getSessionUser();
  const isAdmin = user?.role === "ADMIN";
  const [preflight, regularSeasonStep, renderedDraftStatus, scout, draftChannel] =
    await Promise.all([
      isAdmin ? loadStartDraftPreflight(season) : null,
      isAdmin ? loadRegularSeasonStep(season) : null,
      // What the header chip in this render was built from (request-cached:
      // the layout's own read in the Draft phase). The room refreshes the
      // render when its poll shows another phase.
      getSeasonDraftStatus(season.id),
      // Every pool player's scouting, for the lot card and the pool's cards,
      // before and while the auction runs. A per-season memo, so a room full
      // of tabs refreshing at once costs one build (draft-scout-service.ts).
      getSeasonDraftStatus(season.id).then((status) =>
        draftScoutWanted(status) ? loadDraftScoutInfo(season) : null,
      ),
      isAdmin ? draftChannelReady() : false,
    ]);
  const adminStart = preflight
    ? {
        blocker: preflight.blocker,
        // Same Suspense shape as /admin: the button is there at once with the
        // base confirm, and gains the Discord line when that lookup lands.
        control: (
          <Suspense
            fallback={
              <StartDraftForm
                seasonId={season.id}
                confirm={preflight.confirm}
                disabled={!preflight.canStart}
                size="md"
              />
            }
          >
            <StartDraftControl
              seasonId={season.id}
              confirmBase={preflight.confirm}
              disabled={!preflight.canStart}
              size="md"
            />
          </Suspense>
        ),
      }
    : undefined;
  // Same action and confirm as the Regular season phase button on /admin.
  // The season waits for fixtures, so a finished auction with no schedule
  // points at the schedule card instead.
  // Titled like /admin's next-step banner for the same state, so the room's
  // heading and its button name the same step.
  const adminFinish =
    regularSeasonStep && "needsSchedule" in regularSeasonStep
      ? {
          title: DRAFT_DONE_NEEDS_SCHEDULE_TITLE,
          detail:
            "The Regular season can't start without fixtures. Generate them in Schedule & results on the admin page.",
          control: (
            <Link
              href={adminHref("adm-schedule")}
              className={buttonClasses("accent", "md")}
            >
              Generate the schedule first
            </Link>
          ),
        }
      : regularSeasonStep
        ? {
            title: DRAFT_DONE_START_SEASON_TITLE,
            detail:
              "Until you do, automatic result sync and the weekly Discord reminder stay off.",
            control: (
              <ActionForm
                action={setSeasonPhase}
                hidden={{
                  expectedActiveSeasonId: season.id,
                  phase: SEASON_STATUS.REGULAR_SEASON,
                }}
              >
                <SubmitButton
                  variant="accent"
                  confirm={regularSeasonStep.confirmation}
                >
                  Start the Regular season
                </SubmitButton>
              </ActionForm>
            ),
          }
        : undefined;

  return (
    <div>
      <DraftHeader seasonName={season.name} status={renderedDraftStatus} />
      {/* The waiting room has its own Practice button. */}
      {renderedDraftStatus && renderedDraftStatus !== DRAFT_STATUS.NOT_STARTED ? (
        <div className="my-2 flex sm:justify-end">
          <Link href="/draft/practice" data-practice-entry className={buttonClasses("secondary", "sm", "min-h-11")}>Practice auction</Link>
        </div>
      ) : null}
      {/* The room handles every draft status itself (waiting → live →
          complete) via its poll. A server-rendered gate here went stale the
          moment the admin clicked start, stranding the whole league on a
          dead page at the worst possible time — nominations run on a clock. */}
      <DraftRoom
        seasonId={season.id}
        draftChannel={draftChannel}
        pauseAction={pauseDraftAction}
        resumeAction={resumeDraftAction}
        undoAction={undoLastSaleAction}
        voidLotAction={voidCurrentLotAction}
        adminStart={adminStart}
        adminFinish={adminFinish}
        renderedPhase={{
          seasonStatus: season.status,
          draftStatus: renderedDraftStatus ?? DRAFT_STATUS.NOT_STARTED,
        }}
        scout={scout}
      />
    </div>
  );
}
