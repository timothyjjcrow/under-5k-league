"use server";

import { revalidatePath, updateTag } from "next/cache";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import { refreshLeagueStatus } from "@/lib/league-status-service";
import { refreshLeagueRoles } from "@/lib/discord-league-roles";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readDraftLine } from "@/lib/roll-call-service";
import { requireUser, type SessionUser } from "@/lib/auth";
import { raceHook } from "@/lib/race-hook";
import { getActiveSeason } from "@/lib/season";
import {
  DRAFT_STATUS,
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  type RegistrationType,
} from "@/lib/constants";
import { draftSetupOpen } from "@/lib/draft-setup";
import {
  parseSeenDraftSchedule,
  seenScheduleIsCurrent,
} from "@/lib/draft-readiness";
import {
  keepsStoredMmr,
  medalProvesIneligible,
  mmrFrozenDuringDraftLine,
  mmrLockedAfterDraftNote,
  mmrSelfEditLocked,
  registrationGate,
  registrationSeasonClosedError,
  withdrawGateError,
} from "@/lib/registration";
import { pendingCoverWhere } from "@/lib/standin";
import { takeStandinGame } from "@/lib/standin-game-cookie";
import { sendStandinOfferPost } from "@/lib/standin-offer-post";
import { offerToStandIn } from "@/lib/standin-offer-service";
import {
  cancelPendingStandinRequests,
  standinRequestCancellations,
  StandinRequestsChangedError,
  type CancelledStandinRequest,
} from "@/lib/standin-service";
import { normalizeDiscordName } from "@/lib/discord-name";
import { unlinkDiscordAccount } from "@/lib/discord-link-service";
import {
  INHOUSE_PING_TOGGLE_THROTTLE_SECONDS,
  getLivePingRoleConfig,
  getRoleConfig,
  inhousePingToggleKey,
  setLivePingRole,
  setPingRole,
  signupDiscordPolicy,
  signupDiscordStanding,
} from "@/lib/discord-roles";
import { signupDiscordJudged, signupDiscordRefusal } from "@/lib/signup-discord";
import { bool, clampInt, str } from "@/lib/form";
import {
  parseAccountId,
  steamIdToAccountId,
  fetchPlayerRankTier,
  fetchPubStats,
  fetchRankTier,
} from "@/lib/dota";
import {
  dotaAccountClaimWhere,
  dotaAccountLinkSnapshot,
  effectiveDotaAccountId,
  sameDotaAccountLink,
  storedDotaAccountId,
} from "@/lib/dota-account";
import { retireStaleDotaAccountClaims } from "@/lib/dota-account-service";
import { clampMmrToRank, formatMmrRange, rankMedalName } from "@/lib/rank";
import {
  approvalCoversMedal,
  approvalStanding,
  approvedMedalMmr,
  approvedMmrKeptNote,
} from "@/lib/medal-approval";
import {
  smurfRefusesSignup,
  smurfSignalsFromStored,
  smurfSignupRefusal,
} from "@/lib/smurf-check";
import { loadMedalApproval } from "@/lib/medal-approval-service";
import { leagueBanRefusal } from "@/lib/league-ban";
import { leagueBanFor } from "@/lib/league-ban-service";
import { clampHeroList } from "@/lib/heroes";
import { serializeRoles } from "@/lib/roles";
import { fetchSteamProfiles } from "@/lib/steam";
import { sendDiscordMessage, signupMessage } from "@/lib/discord";
import { inviterForSignup } from "@/lib/invite-credit-service";
import { takeInviteRef } from "@/lib/invite-ref-cookie";
import type { ActionResult } from "@/lib/action-result";
import { mergeAccountRefresh } from "@/lib/account-page";
import { aboutUnchanged, submittedAbout } from "@/lib/about-you";
import { claimProviderCooldown, claimThrottle } from "@/lib/settings";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { isSerializationConflict, isUniqueViolation } from "@/lib/prisma-errors";
import { waitBeforeSerializableRetry } from "@/lib/serializable-retry";
import { publishInhouseRoomChange } from "@/lib/inhouse-room-version";
import { publishDraftRoomChange } from "@/lib/draft-room-version";

function refresh() {
  updateTag(AUTOMATION_GATE_TAG);
  revalidatePath("/", "layout");
  // The #schedule status card counts signups, standins and captain offers.
  void refreshLeagueStatus();
  // A signup, a withdrawal or a Discord unlink can change who holds the
  // Discord Standin role, and an unlink the Captain role
  // (discord-league-roles.ts: the difference only).
  void refreshLeagueRoles();
}

const clearedDraftConfirmation = {
  draftConfirmedRevision: null,
  draftConfirmedAt: null,
  draftConfirmedFor: null,
} as const;

class DraftConfirmationClosedError extends Error {}
class DraftConfirmationChangedError extends Error {}
class RegistrationLifecycleChangedError extends Error {}
class RegistrationRosterChangedError extends Error {}
class RegistrationIdentityChangedError extends Error {}
class RegistrationDiscordChangedError extends Error {}
class RegistrationMmrChangedError extends Error {}
class RegistrationStateChangedError extends Error {}
class RegistrationApprovalChangedError extends Error {}
class DotaAccountCollisionError extends Error {}
/** Banned from the league (league-ban.ts); the message is for the player. */
class RegistrationBannedError extends Error {}

/**
 * A signed-up full player acknowledges the exact draft schedule rendered on
 * /me. Both hidden values are untrusted: identity, registration state and the
 * current schedule are re-read here, and the write also claims the season
 * revision so a stale tab cannot silently confirm a time the player never saw.
 */
export async function confirmDraftReadiness(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }

  const seen = parseSeenDraftSchedule(
    str(formData, "draftRevision"),
    str(formData, "draftAtTs"),
  );
  const expectedActiveSeasonId = str(formData, "expectedActiveSeasonId").trim();
  if (!seen) {
    return { error: "Reload the page and review the draft time again." };
  }
  const expectedRevision = seen.revision;
  const expectedDraftAt = seen.atMs;

  const season = await getActiveSeason();
  if (!season) return { error: "No active season" };
  if (!expectedActiveSeasonId || expectedActiveSeasonId !== season.id) {
    return {
      error:
        "The active season changed — reload and review the current draft time.",
    };
  }
  if (!season.draftAt) {
    return { error: "The draft night has not been scheduled yet." };
  }
  if (
    season.draftRevision !== expectedRevision ||
    season.draftAt.getTime() !== expectedDraftAt
  ) {
    return {
      error: "The draft time changed — reload and confirm the updated time.",
    };
  }

  await raceHook("registration.confirmDraftReadiness.beforeWrite");
  const confirmedAt = new Date();
  try {
    await prisma.$transaction(
      async (tx) => {
        const [currentSeason, draft] = await Promise.all([
          tx.season.findUnique({ where: { id: expectedActiveSeasonId } }),
          tx.draft.findUnique({
            where: { seasonId: expectedActiveSeasonId },
            select: { status: true },
          }),
        ]);
        if (!currentSeason?.isActive) {
          throw new DraftConfirmationChangedError();
        }
        if (!draftSetupOpen(currentSeason.status, draft?.status)) {
          throw new DraftConfirmationClosedError();
        }
        if (
          currentSeason.draftRevision !== expectedRevision ||
          currentSeason.draftAt?.getTime() !== expectedDraftAt
        ) {
          throw new DraftConfirmationChangedError();
        }
        const confirmed = await tx.registration.updateMany({
          where: {
            seasonId: currentSeason.id,
            userId: user.id,
            status: REGISTRATION_STATUS.ACTIVE,
            type: REGISTRATION_TYPE.PLAYER,
            season: {
              draftRevision: expectedRevision,
              draftAt: new Date(expectedDraftAt),
              status: { in: ["SIGNUPS", "DRAFT"] },
              isActive: true,
            },
          },
          data: {
            draftConfirmedRevision: expectedRevision,
            draftConfirmedAt: confirmedAt,
            draftConfirmedFor: new Date(expectedDraftAt),
          },
        });
        if (confirmed.count === 0) {
          throw new DraftConfirmationChangedError();
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof DraftConfirmationClosedError) {
      return { error: "Draft confirmations are closed for this season." };
    }
    if (
      error instanceof DraftConfirmationChangedError ||
      isSerializationConflict(error)
    ) {
      return {
        error:
          "Your signup, season, or draft time just changed — reload and review it again.",
      };
    }
    throw error;
  }

  // A schedule update that lands immediately after the guarded write makes
  // this confirmation honestly stale. Detect it before claiming success; the
  // stored old revision is retained so /me and admin can explain what changed.
  const current = await prisma.season.findUnique({
    where: { id: season.id },
    select: {
      draftRevision: true,
      draftAt: true,
      status: true,
      isActive: true,
    },
  });
  if (
    !current?.isActive ||
    (current.status !== "SIGNUPS" && current.status !== "DRAFT") ||
    current.draftRevision !== expectedRevision ||
    current.draftAt?.getTime() !== expectedDraftAt
  ) {
    refresh();
    return {
      error: "The draft time changed while you confirmed — review it again.",
    };
  }

  refresh();
  return {
    message: "Ready for draft confirmed — thanks for checking in!",
  };
}

/** Join the active season (or update your existing signup: MMR, type, captain). */
export async function saveRegistration(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const season = await getActiveSeason();
  if (!season) return { error: "No active season" };
  const seasonClosed = registrationSeasonClosedError(season.status);
  if (seasonClosed) return { error: seasonClosed };
  // This snapshot is intentionally taken before the optional OpenDota fetch.
  // That network round trip is the widest gap in the action: startDraft can
  // move the season and auction while the player is waiting. The final
  // Serializable write re-asserts both versions before changing the pool.
  const draftSnapshot = await prisma.draft.findUnique({
    where: { seasonId: season.id },
    select: { status: true, updatedAt: true },
  });

  const type =
    str(formData, "type") === REGISTRATION_TYPE.STANDIN
      ? REGISTRATION_TYPE.STANDIN
      : REGISTRATION_TYPE.PLAYER;
  let mmr = clampInt(formData, "mmr", 0, 0, 12000);
  const requestedWantsCaptain = bool(formData, "wantsCaptain");
  const roles = serializeRoles(formData.getAll("roles").map(String));
  // Clamp on whole hero names, not raw characters — a mid-name cut rendered
  // as garbage in the player pool and draft room.
  const favoriteHeroes = clampHeroList(str(formData, "favoriteHeroes"), 200);
  // One "About you" box (see about-you.ts). Trimmed before storing: a
  // whitespace-only note used to render as an empty pair of smart quotes.
  const about = submittedAbout(formData);

  const existing = await prisma.registration.findUnique({
    where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
  });
  // Lets the duplicate-submit integration test hold two requests after both
  // observed "no signup" and prove the unique-key loser is truly idempotent.
  await raceHook("registration.saveRegistration.afterExistingRead");
  // After the draft an existing signup keeps its stored MMR, PLAYER and
  // STANDIN alike (mmrSelfEditLocked says why); a new signup still sets its
  // own. Both facts the lock reads are the snapshot the transaction below
  // re-asserts (season status and version, draft status and version), so a
  // phase change in between refuses the save instead of slipping past the
  // lock. /me disables the box here, and a disabled box submits nothing: no
  // field is "unchanged", never an attempt to clear it, in EVERY phase
  // (keepsStoredMmr), so a tab left open across a lock that has since
  // lifted keeps the number too. A missing field gets no note. Decided
  // before the gate, which then leaves the typed-MMR ceiling to numbers the
  // player entered (mmrKept): an admin's number over it stands.
  let lockedMmrNote = "";
  const mmrLocked =
    !!existing && mmrSelfEditLocked(season.status, draftSnapshot?.status);
  // An admin's approval over the medal limit (medal-approval.ts) sets the
  // MMR they play at, and the player can't change it: an admission (a new
  // signup, or a return from WITHDRAWN) stores the approved number, an
  // ACTIVE signup keeps its own (admins correct it with setRegistrationMmr).
  // Either way the number is kept, not typed, so the typed-MMR ceiling
  // doesn't judge it and the medal clamp doesn't move it. Re-read inside the
  // write's transaction below: one removed in between refuses the save. Any
  // approval sets the number and clears the smurf check; only one asked for
  // the medal lets a medal over the line in (approvalCoversMedal).
  const approval = await loadMedalApproval(user.id);
  const approvedMmr = approvedMedalMmr(approval);
  const coversMedal = approvalCoversMedal(approval);
  const mmrKept =
    approvedMmr !== null ||
    keepsStoredMmr({
      hasExisting: !!existing,
      locked: mmrLocked,
      mmrSubmitted: formData.has("mmr"),
    });
  if (approvedMmr !== null) {
    const keep =
      existing?.status === REGISTRATION_STATUS.ACTIVE ? existing.mmr : approvedMmr;
    if (formData.has("mmr") && str(formData, "mmr").trim() !== "" && mmr !== keep) {
      lockedMmrNote = approvedMmrKeptNote(keep, approval?.reason);
    }
    mmr = keep;
  } else if (existing && mmrKept) {
    if (mmrLocked && formData.has("mmr") && mmr !== existing.mmr) {
      lockedMmrNote = mmrLockedAfterDraftNote(existing.mmr);
    }
    mmr = existing.mmr;
  }
  // Captain volunteering is a signup-phase decision for full players. A
  // disabled checkbox does not submit, so after signups preserve the stored
  // answer rather than silently clearing it; standins never enter the captain
  // candidate pool.
  const wantsCaptain =
    type === REGISTRATION_TYPE.PLAYER
      ? season.status === "SIGNUPS"
        ? requestedWantsCaptain
        : (existing?.wantsCaptain ?? false)
      : false;

  // The player's ranked medal, needed BEFORE the gate: claimed MMR is
  // validated against it. On a brand-new signup with no stored medal, pull it
  // from Dota (via OpenDota — the free public API over Valve's match data
  // that Dotabuff-style sites read too; Dotabuff itself has no public API) so
  // captains see a rank without the player manually linking their account
  // first. Best-effort: fetchPlayerRankTier never throws and returns null
  // when the profile is private or unavailable. Only fetch when they don't
  // already have a medal, so we never overwrite a good value with a null and
  // never re-hit the API on signup edits.
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      dotaAccountIdV2: true,
      legacyDotaAccountId: true,
      rankTier: true,
      rankTierManual: true,
      discordId: true,
      pubStats: true,
    },
  });
  let rankTier = dbUser?.rankTier ?? null;
  let medalLabel = "";
  // The gate's facts other than the medal, judged once with the medal on
  // file BEFORE asking OpenDota and again with whatever it returns.
  const gateFacts = {
    season,
    type,
    mmr,
    hasExisting: !!existing,
    existingType: (existing?.type as RegistrationType | undefined) ?? null,
    // The medal half of the ceiling is judged only at ADMISSION — an already
    // ACTIVE registrant keeps editing (the admin's rank sync is warn-only, so
    // a medal it merely flagged must not brick their form). existingStatus is
    // what tells the gate which of the two this submit is.
    existingStatus: existing?.status ?? null,
    mmrKept,
    medalApproved: coversMedal,
  };
  // Refuse what no medal could change (an MMR over the ceiling, player
  // signups closed) before the provider call: a refused submit stores
  // nothing, so every retry used to ask OpenDota again, and one script could
  // spend the league's shared allowance a refusal at a time.
  const earlyGateError = registrationGate({ ...gateFacts, rankTier });
  if (earlyGateError) return { error: earlyGateError };
  // A banned player is told so before any provider call too; the write's
  // transaction reads the ban again and is what keeps them out.
  const banned = await leagueBanFor(prisma, user.id, season.id);
  if (banned) {
    revalidatePath("/me");
    return { error: leagueBanRefusal(banned) };
  }
  // Discord before a new signup (signup-discord.ts): a linked account that is
  // in the league's server. Judged at admission only, before the OpenDota
  // fetch for the same reason as the early gate (a refused submit stores
  // nothing, so it must spend nothing), and live (signupDiscordStanding). The
  // account it judged is re-read inside the write's transaction below: a
  // re-link to another account in between would sign up an account nobody
  // checked. A refusal re-renders /me, whose signup card then shows the step.
  const discordJudged =
    signupDiscordJudged(existing?.status) && signupDiscordPolicy().linkRequired;
  const discordBlocker = discordJudged
    ? await signupDiscordStanding(dbUser?.discordId ?? null)
    : null;
  if (discordBlocker) {
    revalidatePath("/me");
    return { error: signupDiscordRefusal(discordBlocker) };
  }
  const judgedDiscordId = discordJudged ? (dbUser?.discordId ?? null) : undefined;
  if (!existing && dbUser && dbUser.rankTier == null && !dbUser.rankTierManual) {
    const accountId = effectiveDotaAccountId({
      ...dbUser,
      steamId: user.steamId,
    });
    // The same per-player OpenDota cooldown as Refresh my Steam & Dota info
    // (claimed only when a fetch would happen). Inside it, sign up without a
    // medal; the hourly player data refresh fills it in.
    const claim = accountId
      ? await claimProviderCooldown("open-dota-profile", user.id, accountId)
      : null;
    const fetched =
      accountId && claim === "claimed" ? await fetchPlayerRankTier(accountId) : null;
    if (fetched != null) {
      // The OpenDota request can take seconds. Another tab may link a
      // different Dota account while it is in flight, so claim both facts we
      // fetched against instead of stamping the old account's medal onto the
      // new link. If the claim loses, use whatever rank is current now.
      await raceHook("registration.saveRegistration.beforeRankWrite");
      const stored = await prisma.user.updateMany({
        where: {
          id: user.id,
          rankTier: null,
          rankTierManual: false,
          ...dotaAccountLinkSnapshot(dbUser),
        },
        data: { rankTier: fetched },
      });
      if (stored.count === 1) {
        rankTier = fetched;
        medalLabel = ` · ${rankMedalName(fetched)}`;
      } else {
        const current = await prisma.user.findUnique({
          where: { id: user.id },
          select: { rankTier: true },
        });
        rankTier = current?.rankTier ?? null;
        medalLabel = rankTier == null ? "" : ` · ${rankMedalName(rankTier)}`;
      }
    }
  }

  // Hard MMR ceiling (the soft limit doesn't block) + "new full players only
  // during SIGNUPS" (standins stay open through PLAYOFFS; COMPLETE freezes
  // every signup). Rules live in registrationGate — judged on the RAW claim plus
  // the medal (never the clamped value: the clamp snaps down to a floor
  // under the ceiling, so gating post-clamp would admit any overstated lie).
  const gateError = registrationGate({ ...gateFacts, rankTier });
  if (gateError) return { error: gateError };
  // The smurf check (smurf-check.ts; Tim, 2026-11-27), at admission like
  // the medal: the player's stored OpenDota snapshot, judged with the medal
  // as it now stands (a higher medal expects more games), so after the
  // fetch above. It makes no call of its own: login fills a missing
  // snapshot, and none, or one with no visible games, flags nobody. Any
  // admin approval clears it; the transaction re-reads that approval. A
  // refusal re-renders /me, whose card then offers the ask.
  const smurfFound = smurfSignalsFromStored(dbUser?.pubStats, rankTier);
  if (
    smurfRefusesSignup({
      signals: smurfFound,
      existingStatus: existing?.status ?? null,
      approved: approvedMmr !== null,
    })
  ) {
    revalidatePath("/me");
    return { error: smurfSignupRefusal(smurfFound) };
  }

  // Draft-night lock: while the auction is LIVE or PAUSED, an existing signup
  // can't change anything the engine is actively selling from. Three doors,
  // each with its own failure mode:
  //  * TYPE: a flip yanks the player out of the pool — nastiest as the player
  //    ON THE BLOCK flipping to standin, which rendered a headless lot that
  //    still charged the team. resolveExpiredNomination voids a non-PLAYER
  //    lot as the write-time backstop; the refusal belongs here, where the
  //    player can read it. (The mirror — STANDIN→PLAYER injecting into a
  //    running pool — is already refused by registrationGate + promoteGate.)
  //  * REVIVAL: a WITHDRAWN player resubmitting sets status ACTIVE below, so
  //    they'd inject themselves into the live pool between lots. The /me UI
  //    disables that tile, but a replayed POST never reads the UI.
  //  * MMR: getDraftState re-reads Registration.mmr on every room poll — it
  //    feeds the pool's MMR sort, the nominated panel, and
  //    resolveStalledNomination's top-MMR auto-pick — and the admin's
  //    Edit-MMR forms are deliberately hidden once the draft starts, so a
  //    mid-auction rewrite had no counter. FREEZE the number instead of
  //    refusing the submit (role/hero/note edits are still useful to the
  //    captains bidding), and say so in the toast — never a silent rewrite.
  if (existing) {
    const wantsTypeFlip = type !== existing.type;
    // WITHDRAWN only, NOT `!== ACTIVE`: a REMOVED player must fall through to
    // the write-time `{ not: REMOVED }` claim below, whose refusal says the
    // true thing ("an admin removed your signup — message them"). Catching
    // them here instead told a moderated user that rejoining "reopens once
    // the draft finishes" — a promise the claim will never keep.
    const wantsRevival =
      existing.status === REGISTRATION_STATUS.WITHDRAWN &&
      type === REGISTRATION_TYPE.PLAYER;
    // PLAYER rows only: everything the freeze protects (the pool's MMR sort,
    // the nominated panel, resolveStalledNomination's top-MMR auto-pick)
    // filters type PLAYER, so a standin's MMR feeds nothing the auction sells
    // from — and standins REGISTER during draft night, typos included; their
    // corrections must stay live (the admin standin MMR form is un-gated for
    // the same reason).
    const wantsMmrChange =
      existing.type === REGISTRATION_TYPE.PLAYER && mmr !== existing.mmr;
    if (wantsTypeFlip || wantsRevival || wantsMmrChange) {
      if (
        draftSnapshot?.status === DRAFT_STATUS.IN_PROGRESS ||
        draftSnapshot?.status === DRAFT_STATUS.PAUSED
      ) {
        if (wantsTypeFlip) {
          return {
            error:
              "The draft is running — switching between player and standin reopens once it finishes",
          };
        }
        if (wantsRevival) {
          return {
            error:
              "The draft is running — rejoining the player pool reopens once it finishes",
          };
        }
        mmr = existing.mmr;
        lockedMmrNote = ` · ${mmrFrozenDuringDraftLine(existing.mmr)}`;
      }
    }
  }

  // Medal check: a claim outside the medal's plausible window (blank
  // included) snaps to the window's floor — the conservative estimate. No
  // medal on file = the typed value stands. An UNCHANGED resubmit is never
  // re-clamped: the stored number is already league-approved (clamped at its
  // own save, or set by an admin override — the escape hatch for stale
  // medals, which editing your roles must not silently destroy).
  // An approved player's number is the admin's, never clamped (above).
  const untouched =
    approvedMmr !== null || (!!existing && mmr === existing.mmr);
  const check = untouched
    ? { mmr, adjusted: false, range: null }
    : clampMmrToRank(mmr, rankTier);

  // A rostered player can't flip themselves to STANDIN: their TeamMember row
  // survives the switch, so they'd sit on a roster AND in the standin pool —
  // assignable to cover the very teams they play against.
  if (type === REGISTRATION_TYPE.STANDIN) {
    const rostered = await prisma.teamMember.findUnique({
      where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
    });
    if (rostered) {
      return {
        error:
          "You're on a roster this season — ask an admin to release you before switching to standin",
      };
    }
  }

  // An admin removed this signup. The upsert below sets status ACTIVE
  // unconditionally, so without a check the player just reloaded /me and put
  // themselves straight back in the pool — there was no way to keep anyone out.
  // A self-withdrawal (status WITHDRAWN) stays freely reversible.
  //
  // That check is THIS `where`, and deliberately nothing else: it used to be
  // duplicated as an `if` on the row read at the top of the request, which read
  // as belt-and-braces but was strictly weaker — the upsert's `update` branch
  // still wrote ACTIVE unconditionally, so an admin removing the signup in the
  // gap was silently undone. Keeping the read-time copy would also have made
  // the guard untestable: every test would stop at the `if` and pass just as
  // happily with the WHERE deleted. One enforcement point, at the write.
  // The medal exemption above is a READ-time judgement about a row fetched
  // several round trips back, so re-assert it in the WHERE. When the medal is
  // ineligible we reached this line ONLY via the already-ACTIVE exemption, so
  // the write may touch an ACTIVE row and nothing else: a self-withdrawal
  // landing in the gap would otherwise be revived straight back to ACTIVE,
  // which for this player is a re-ADMISSION the gate refuses. (WITHDRAWN stays
  // freely reversible for everyone the ceiling doesn't exclude — the
  // `{ not: REMOVED }` branch, unchanged.) The predicate keeps the KEY name
  // `status`, so the ratchet's claim id (saveRegistration::status#1) is
  // untouched and its protecting test still kills the mutant.
  // An approved player is let in by the approval, which the transaction
  // re-reads, so their medal claims nothing here. The smurf check's
  // findings bar a re-admission the same way: a flagged player got this far
  // only through the ACTIVE exemption.
  const medalIneligible = !coversMedal && medalProvesIneligible(rankTier);
  const smurfBarred = approvedMmr === null && smurfFound.length > 0;
  const statusClaim =
    medalIneligible || smurfBarred
      ? REGISTRATION_STATUS.ACTIVE
      : { not: REGISTRATION_STATUS.REMOVED };
  // A type change or a return from WITHDRAWN is a new season commitment. Keep
  // confirmations through ordinary profile edits, but never let a former
  // standin/rejoined player inherit an old "ready" badge.
  const resetDraftConfirmation =
    !!existing &&
    (existing.type !== type || existing.status !== REGISTRATION_STATUS.ACTIVE);
  // Joining the draft pool from a form that showed the draft time counts as
  // confirming it: the player has just read "Draft night: …" and pressed
  // Join, and asking again in a box above the button they pressed left many
  // unconfirmed. Only for a real join (new, returning from withdrawn, or a
  // standin becoming a full player), never an ordinary edit, and only when
  // the season's schedule still matches what the page showed. That last check
  // runs INSIDE the write's transaction below, so a stale tab can't confirm a
  // time the player never saw.
  const seenDraft =
    type === REGISTRATION_TYPE.PLAYER &&
    (!existing || resetDraftConfirmation) &&
    str(formData, "seenDraftSeasonId").trim() === season.id
      ? parseSeenDraftSchedule(
          str(formData, "seenDraftRevision"),
          str(formData, "seenDraftAtTs"),
        )
      : null;
  let confirmedDraft = false;
  // New text goes to captainNote and clears the old goals column. A box
  // submitted exactly as the form showed it leaves both columns untouched, so
  // an old two-part answer is only merged once the player edits it.
  const aboutData =
    existing && aboutUnchanged(about, existing)
      ? {}
      : { captainNote: about, statement: "" };
  const registrationData = {
    type,
    mmr: check.mmr,
    wantsCaptain,
    roles,
    favoriteHeroes,
    ...aboutData,
    status: REGISTRATION_STATUS.ACTIVE,
    ...(resetDraftConfirmation ? clearedDraftConfirmation : {}),
  };

  // Seam: a rival may change the signup or start the auction after every
  // read above. The authoritative lifecycle read and the write below share a
  // SERIALIZABLE transaction. In Postgres that makes startDraft's pool read
  // and this pool write conflict instead of both committing; the copied
  // season/draft versions also make the deterministic pre-snapshot ordering
  // fail cleanly on SQLite.
  await raceHook("registration.saveRegistration.beforeWrite");
  let createdNew = false;
  let saved = false;
  for (let attempt = 0; attempt < 2 && !saved; attempt += 1) {
    try {
      createdNew = await prisma.$transaction(
        async (tx) => {
          const [
            currentSeason,
            currentDraft,
            currentRegistration,
            currentUser,
            seat,
            currentApproval,
            currentBan,
          ] = await Promise.all([
            tx.season.findUnique({
              where: { id: season.id },
              select: {
                isActive: true,
                status: true,
                updatedAt: true,
                draftRevision: true,
                draftAt: true,
              },
            }),
            tx.draft.findUnique({
              where: { seasonId: season.id },
              select: { status: true, updatedAt: true },
            }),
            tx.registration.findUnique({
              where: {
                seasonId_userId: { seasonId: season.id, userId: user.id },
              },
              select: { id: true, status: true, mmr: true },
            }),
            tx.user.findUnique({
              where: { id: user.id },
              select: { rankTier: true, discordId: true },
            }),
            type === REGISTRATION_TYPE.STANDIN
              ? tx.teamMember.findUnique({
                  where: {
                    seasonId_userId: {
                      seasonId: season.id,
                      userId: user.id,
                    },
                  },
                  select: { id: true },
                })
              : Promise.resolve(null),
            tx.medalApproval.findUnique({
              where: { userId: user.id },
              select: { status: true, mmr: true, reason: true },
            }),
            leagueBanFor(tx, user.id, season.id),
          ]);
          // A ban reads this signup inside its own Serializable transaction,
          // so the two can't both commit having missed each other.
          if (currentBan) throw new RegistrationBannedError(leagueBanRefusal(currentBan));

          const draftPresenceChanged = !!currentDraft !== !!draftSnapshot;
          const draftVersionChanged =
            !draftPresenceChanged &&
            currentDraft != null &&
            draftSnapshot != null &&
            (currentDraft.status !== draftSnapshot.status ||
              currentDraft.updatedAt.getTime() !==
                draftSnapshot.updatedAt.getTime());
          if (
            !currentSeason?.isActive ||
            currentSeason.status !== season.status ||
            currentSeason.updatedAt.getTime() !== season.updatedAt.getTime() ||
            draftPresenceChanged ||
            draftVersionChanged
          ) {
            throw new RegistrationLifecycleChangedError();
          }
          if (!currentUser || currentUser.rankTier !== rankTier) {
            throw new RegistrationIdentityChangedError();
          }
          // The approval the save judged, still the one standing: one
          // removed since would admit a player over the line, or one the
          // smurf check flagged, that nobody let in, and one granted or
          // re-asked since would store a typed number over the admin's.
          const standing = approvalStanding(currentApproval);
          if (standing.mmr !== approvedMmr || standing.coversMedal !== coversMedal) {
            throw new RegistrationApprovalChangedError();
          }
          // The Discord account the signup rule judged, still the one linked:
          // an unlink or a re-link to another account since would admit a
          // player on an account nobody checked.
          if (
            judgedDiscordId !== undefined &&
            currentUser.discordId !== judgedDiscordId
          ) {
            throw new RegistrationDiscordChangedError();
          }
          // An admin can correct MMR while this request is in flight without
          // changing the medal. Keep that newer correction and let the player
          // review it before submitting another profile or MMR edit.
          if (existing && currentRegistration?.mmr !== existing.mmr) {
            throw new RegistrationMmrChangedError();
          }
          if (seat) throw new RegistrationRosterChangedError();

          // Postgres-only seam: startDraft commits after the snapshot above
          // but before this write. SERIALIZABLE must choose one winner.
          await raceHook("registration.saveRegistration.afterLifecycleGate");

          // The draft time the form showed, judged against the schedule this
          // transaction read (the revision, the time, and setup still open).
          // A mismatch is not an error: the player joins, unconfirmed, and
          // /me asks them to confirm the current time as before.
          const confirmNow =
            !!seenDraft &&
            seenScheduleIsCurrent(seenDraft, currentSeason) &&
            draftSetupOpen(currentSeason.status, currentDraft?.status);
          const writeData = confirmNow
            ? {
                ...registrationData,
                draftConfirmedRevision: seenDraft.revision,
                draftConfirmedAt: new Date(),
                draftConfirmedFor: new Date(seenDraft.atMs),
              }
            : registrationData;
          confirmedDraft = confirmNow;

          const revived = await tx.registration.updateMany({
            where: {
              seasonId: season.id,
              userId: user.id,
              status: statusClaim,
            },
            data: writeData,
          });
          if (revived.count === 1) return false;

          // A row that failed the guarded update is REMOVED, or (for an
          // ineligible medal) no longer ACTIVE. Refuse it in this transaction
          // instead of attempting a create and learning through P2002.
          if (currentRegistration) throw new RegistrationStateChangedError();

          await tx.registration.create({
            data: {
              seasonId: season.id,
              userId: user.id,
              ...writeData,
            },
          });
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      saved = true;
    } catch (error) {
      if (error instanceof RegistrationBannedError) {
        revalidatePath("/me");
        return { error: error.message };
      }
      if (error instanceof RegistrationLifecycleChangedError) {
        return {
          error:
            "The season or draft changed while you submitted — reload and review your signup before trying again.",
        };
      }
      if (error instanceof RegistrationIdentityChangedError) {
        return {
          error:
            "Your verified Dota details changed while you submitted — reload before trying again.",
        };
      }
      if (error instanceof RegistrationDiscordChangedError) {
        revalidatePath("/me");
        return {
          error:
            "Your Discord link changed while you submitted — check the Discord card, then try again.",
        };
      }
      if (error instanceof RegistrationMmrChangedError) {
        return {
          error:
            "Your MMR changed while you submitted — reload and review the updated number before trying again.",
        };
      }
      if (error instanceof RegistrationApprovalChangedError) {
        revalidatePath("/me");
        return {
          error:
            "An admin changed your approval while you submitted — reload and try again.",
        };
      }
      if (error instanceof RegistrationRosterChangedError) {
        return {
          error:
            "You've just joined a roster — ask an admin to release you before switching to standin.",
        };
      }
      if (error instanceof RegistrationStateChangedError) {
        return {
          error: medalIneligible
            ? "Your signup isn't active any more, and your medal is above the league's MMR ceiling — an admin has to put you back in the pool."
            : smurfBarred
              ? "Your signup isn't active any more, and the smurf check needs an admin to look at your account before you sign up again — ask on this page."
              : existing
              ? "An admin removed your signup for this season — message them if you think that's a mistake."
              : "That signup changed while you submitted — reload before trying again.",
        };
      }
      const staleWrite = isUniqueViolation(error) || isSerializationConflict(error);
      if (staleWrite && attempt === 0) {
        await waitBeforeSerializableRetry(1);
        continue;
      }
      if (staleWrite) {
        return {
          error:
            "That signup, season, or draft changed while you submitted — reload before trying again.",
        };
      }
      throw error;
    }
  }
  if (!saved) {
    return {
      error:
        "That signup, season, or draft changed while you submitted — reload before trying again.",
    };
  }
  // Rule P: the inhouse room shows a player's signup positions when they
  // never chose inhouse ones. Publish before the Discord announcement below.
  await publishInhouseRoomChange();
  // …and the draft room's pool shows the signup (draft-room-version.ts).
  await publishDraftRoomChange();

  // A new signup consumes this browser's invite tag, credited or not, so the
  // first link is the last word (invite-credit.ts).
  const inviteRef = createdNew ? await takeInviteRef() : null;

  // Announce brand-new full-player signups (not updates or standins) with the
  // site's current ask: players to the season's team goal, or past it,
  // players to the next full team. A new captain volunteer says so: teams
  // are captains, so it's the signup that adds a team. A brand-new player
  // who came through a signed-up player's invite link names the inviter;
  // that lookup is best-effort, after the commit, and never fails a signup.
  if (createdNew && type === REGISTRATION_TYPE.PLAYER) {
    const [playerCount, invitedBy, line] = await Promise.all([
      prisma.registration.count({
        where: { seasonId: season.id, status: "ACTIVE", type: "PLAYER" },
      }),
      inviterForSignup({
        seasonId: season.id,
        newUserId: user.id,
        ref: inviteRef,
      }).catch(() => null),
      // While the roll call is open the post counts draft spots instead of
      // teams. Best-effort: a failed read only costs the post that line.
      readDraftLine(prisma, season).catch(() => null),
    ]);
    const captains = line ? line.captainsIn.length + line.captainsOut.length : 0;
    await sendDiscordMessage(
      signupMessage(
        user.name,
        playerCount,
        season,
        season.draftAt?.getTime() ?? null,
        wantsCaptain,
        invitedBy,
        line
          ? {
              seats: line.seats,
              lockedIn: line.order.length,
              players: Math.max(0, playerCount - captains),
            }
          : null,
      ),
    );
  }

  // A standin signup that came from a game on the Standins page ("Register
  // as a standin to play" remembers it in a cookie): the same submit puts
  // them on that game's list, so nobody signs up and then has to go back and
  // tap again. Consumed by any standin save, taken or not, so a later edit
  // never offers again. After the commit and best-effort, like the invite
  // tag: it must never fail a signup. offerToStandIn re-checks everything
  // (the side still needs someone, the night is free), and its refusal is
  // said in the toast instead of a silent nothing.
  let standinGameNote = "";
  if (type === REGISTRATION_TYPE.STANDIN) {
    const game = await takeStandinGame();
    if (game) {
      try {
        const offer = await offerToStandIn({ ...game, userId: user.id });
        await sendStandinOfferPost(offer);
        standinGameNote = ` · ${offer.ok ? offer.message : offer.error}`;
      } catch {
        standinGameNote =
          " · we couldn't add you to that game's list; say you can play on the Standins page";
      }
    }
  }

  // Tell the player what the medal check did to their number — a silent
  // rewrite of a form value they typed would read as a bug.
  let mmrNote = "";
  if (check.adjusted && check.range) {
    const medal = rankMedalName(rankTier);
    const range = formatMmrRange(check.range);
    mmrNote =
      mmr === 0
        ? ` · MMR estimated at ${check.mmr} from your ${medal} medal`
        : check.mmr === 0
          ? ` · MMR left unknown — ${mmr} doesn't fit your ${medal} medal (${range}); captains will judge by the medal`
          : ` · MMR set to ${check.mmr} — your ${medal} medal puts you in the ${range} range`;
  }

  refresh();
  return {
    message:
      (existing
        ? "Signup updated"
        : (type === REGISTRATION_TYPE.STANDIN
            ? "Registered as a standin"
            : "You're signed up!") +
          // The adjustment note already names the medal — don't say it twice.
          (mmrNote ? "" : medalLabel)) +
      mmrNote +
      lockedMmrNote +
      (confirmedDraft ? " · you're down as ready for draft night" : "") +
      standinGameNote,
  };
}

/**
 * Withdraw from the active season. Rostered players and captains must be
 * released/replaced by an admin first — withdrawing them leaves their
 * TeamMember row in place and orphans the roster (mirrors the standin guard
 * in saveRegistration). Guard shared with the admin flow via withdrawGateError.
 */
export async function leaveLeague(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const season = await getActiveSeason();
  if (!season) return { error: "No active season" };
  const seasonClosed = registrationSeasonClosedError(season.status);
  if (seasonClosed) return { error: seasonClosed };

  const reg = await prisma.registration.findUnique({
    where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
  });
  if (!reg) return { error: "You're not signed up for this season." };

  const [member, captainTeam, draft, pendingAssignments] = await Promise.all([
    prisma.teamMember.findUnique({
      where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
    }),
    prisma.team.findFirst({
      where: { seasonId: season.id, captainId: user.id },
    }),
    prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true, nominatedUserId: true },
    }),
    // Standin cover they still owe. Withdrawing over the top of it leaves the
    // covered team looking staffed on match night by someone who has left.
    prisma.standinAssignment.count({
      where: pendingCoverWhere(user.id, season.id),
    }),
  ]);
  const onTheBlock =
    !!draft &&
    (draft.status === DRAFT_STATUS.IN_PROGRESS ||
      draft.status === DRAFT_STATUS.PAUSED) &&
    draft.nominatedUserId === user.id;

  const gateError = withdrawGateError({
    status: reg.status,
    isOnTheBlock: onTheBlock,
    isCaptain: !!captainTeam,
    isRostered: !!member,
    pendingAssignments,
    // This is the player's own Withdraw button — speak to them, and only
    // prescribe actions they can actually take.
    audience: "self",
  });
  if (gateError) return { error: gateError };

  // Seam: an admin REMOVING this signup in the gap between the gate's reads and
  // the write below. Everything above ran on rows read several statements ago,
  // and this is the one rival whose result must NOT be overwritten — see the
  // claim's own note.
  await raceHook("registration.leaveLeague.beforeWithdraw");

  // SERIALIZABLE, not a plain write: the cover count above and the status write
  // here are a write-skew pair with assignStandinGuarded, which reads this
  // registration and writes a StandinAssignment. Under read-committed a captain
  // arranging cover in that window and this withdrawal both commit, leaving a
  // WITHDRAWN standin holding live cover — the exact state the new guard exists
  // to prevent. Re-counting INSIDE the transaction puts the assignments in this
  // transaction's read set so Postgres can spot the cycle (P2034).
  let cancelledRequests: CancelledStandinRequest[] = [];
  try {
    cancelledRequests = await prisma.$transaction(
      async (tx) => {
        const [live, currentDraft, currentSeason] = await Promise.all([
          tx.standinAssignment.count({
            where: pendingCoverWhere(user.id, season.id),
          }),
          tx.draft.findUnique({
            where: { seasonId: season.id },
            select: { status: true, nominatedUserId: true },
          }),
          tx.season.findUnique({
            where: { id: season.id },
            select: { isActive: true, status: true },
          }),
        ]);
        if (!currentSeason?.isActive) throw new Error("SEASON_CHANGED");
        if (registrationSeasonClosedError(currentSeason.status)) {
          throw new Error("SEASON_CLOSED");
        }
        if (live > 0) throw new Error("COVER_APPEARED");
        if (
          currentDraft &&
          (currentDraft.status === DRAFT_STATUS.IN_PROGRESS ||
            currentDraft.status === DRAFT_STATUS.PAUSED) &&
          currentDraft.nominatedUserId === user.id
        ) {
          throw new Error("ON_BLOCK");
        }
        // The "you're on a roster — get released first" half of the gate was
        // judged on reads taken outside this transaction, so a draft sale or a
        // free-agent signing landing in the gap let a ROSTERED player withdraw:
        // their seat stays filled by a WITHDRAWN registration, which the
        // capacity math and the standin pool both then misread. Re-checked in
        // here so it is both re-asserted and in this transaction's read set.
        const seat = await tx.teamMember.findUnique({
          where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
          select: { isCaptain: true },
        });
        if (seat)
          throw new Error(seat.isCaptain ? "IS_CAPTAIN" : "IS_ROSTERED");
        // `status: "ACTIVE"` is the whole reason this is an updateMany. The
        // gate above judged a row read before several more round trips, and an
        // admin REMOVAL landing in that gap must survive: without the
        // predicate this writes WITHDRAWN straight over REMOVED, which is the
        // one signup state the player can't clear themselves — they would
        // simply re-register and be back in the pool. Zero rows means we lost
        // that race; THROW rather than return, so the transaction rolls back
        // and the caller can't be told they withdrew when nothing moved.
        const withdrawn = await tx.registration.updateMany({
          where: { seasonId: season.id, userId: user.id, status: "ACTIVE" },
          data: {
            status: "WITHDRAWN",
            ...clearedDraftConfirmation,
          },
        });
        if (withdrawn.count === 0) throw new Error("NOT_ACTIVE");
        // Bookings refuse the withdrawal above; requests to have them stand in
        // don't (a request is not cover). Left PENDING, each would hold its
        // seat on a match they can no longer play, and no agree could pass
        // (judgeCover wants an ACTIVE signup), so close them with the
        // withdrawal: same predicate as the cover count, this season's
        // unplayed matches. Past the first write, a lost claim throws.
        return cancelPendingStandinRequests(
          tx,
          pendingCoverWhere(user.id, season.id),
          user.id,
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    if (e instanceof StandinRequestsChangedError)
      return {
        error:
          "A captain just answered a request for you to stand in — reload and try again.",
      };
    if ((e as Error).message === "COVER_APPEARED")
      return {
        error:
          "You've just been assigned to stand in for an unplayed match — that has to be removed first.",
      };
    if ((e as Error).message === "ON_BLOCK")
      return {
        error:
          "You're on the auction block right now — wait for the lot to settle before withdrawing.",
      };
    if ((e as Error).message === "IS_CAPTAIN")
      return {
        error:
          "You're a captain this season — an admin has to hand the team over before you can leave.",
      };
    if ((e as Error).message === "IS_ROSTERED")
      return {
        error:
          "You've just been drafted or signed to a team — ask an admin to release you first.",
      };
    if ((e as Error).message === "NOT_ACTIVE")
      return {
        error:
          "Your signup isn't active any more — reload to see where it stands.",
      };
    if ((e as Error).message === "SEASON_CHANGED")
      return {
        error: "The active season changed — reload before withdrawing.",
      };
    if ((e as Error).message === "SEASON_CLOSED")
      return {
        error: "This season is complete — its signup history is now read-only.",
      };
    if (isSerializationConflict(e))
      return { error: "Your signup just changed — reload and try again." };
    throw e;
  }
  // Rule P (draft-room-version.ts): the draft room's pool drops them.
  await publishDraftRoomChange();
  // After the commit, best-effort: each asking captain hears their request is
  // off and has to line up someone else.
  await sendStandinLeftPosts(cancelledRequests);
  refresh();
  return {
    message:
      "Withdrawn from this season" +
      (cancelledRequests.length > 0
        ? ` · ${cancelledRequestsNote(cancelledRequests.length)}`
        : ""),
  };
}

/** "2 standin requests for you were cancelled", for the toast. */
function cancelledRequestsNote(count: number): string {
  return count === 1
    ? "1 standin request for you was cancelled"
    : `${count} standin requests for you were cancelled`;
}

/** Tell each asking captain, after the commit; a failed post changes nothing. */
async function sendStandinLeftPosts(
  cancelled: CancelledStandinRequest[],
): Promise<void> {
  if (cancelled.length === 0) return;
  try {
    const posts = await standinRequestCancellations(cancelled, "STANDIN_LEFT");
    for (const post of posts) {
      await sendDiscordMessage(post.announcement, post.mentions);
    }
  } catch {
    // Best-effort: the requests are closed and their seats free either way.
  }
}

/** Use the current user's Steam-verified Dota account and fetch their medal. */
export async function updateDotaAccount(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const raw = str(formData, "dotaAccountId").trim();
  const linkedBefore = await prisma.user.findUnique({
    where: { id: user.id },
    select: { dotaAccountIdV2: true, legacyDotaAccountId: true },
  });
  if (!linkedBefore) return { error: "Sign in required" };
  const verifiedAccountId = steamIdToAccountId(user.steamId);
  const storedBefore = storedDotaAccountId(linkedBefore);

  let accountId: number | null;
  let expectedOverride: number | null;
  if (!raw) {
    accountId = verifiedAccountId;
    expectedOverride = null;
  } else {
    const parsed = parseAccountId(raw);
    if (!parsed) {
      return {
        error: "Enter an account id, SteamID64, or Dotabuff/OpenDota URL",
      };
    }
    // A pasted public profile proves only that the account exists; it proves
    // nothing about who controls it. Steam OpenID is the ownership proof, and
    // the 32-bit Dota id is deterministic from that authenticated SteamID64.
    // Accept that verified id (stored as NULL so every consumer derives it),
    // or an unchanged legacy override solely for backward-compatible refresh.
    // A legacy value can be cleared, but cannot be changed to another
    // unverified account through this self-service action.
    const unchangedGrandfatheredOverride =
      storedBefore != null &&
      parsed === storedBefore &&
      parsed !== verifiedAccountId;
    if (parsed !== verifiedAccountId && !unchangedGrandfatheredOverride) {
      return {
        error:
          "That Dota account does not match the Steam account you signed in with. Sign out and use the Steam account that owns it.",
      };
    }
    accountId = parsed;
    expectedOverride = unchangedGrandfatheredOverride ? parsed : null;
  }

  const previousEffectiveId = effectiveDotaAccountId({
    ...linkedBefore,
    steamId: user.steamId,
  });
  const accountChanged = previousEffectiveId !== accountId;
  // An unchanged legacy override is copied into v2 but retained in the old
  // physical column for rollback. Choosing the Steam identity (or clearing an
  // underivable link) proves this user's own legacy fallback is stale.
  const linkedAfter = {
    dotaAccountIdV2: expectedOverride,
    legacyDotaAccountId:
      expectedOverride == null ? null : linkedBefore.legacyDotaAccountId,
  };
  const desiredLinkIsCurrent = async () => {
    const current = await prisma.user.findUnique({
      where: { id: user.id },
      select: { dotaAccountIdV2: true, legacyDotaAccountId: true },
    });
    return current != null && sameDotaAccountLink(current, linkedAfter);
  };
  try {
    // Claim the account transition against the override we actually read. If
    // another tab committed first, this action stands down rather than
    // silently replacing it. Metadata is cleared only when the EFFECTIVE
    // account changes: a failed OpenDota fetch must preserve valid data for an
    // unchanged link, but must never leave the old account's medal/scouting
    // attached to a new one.
    // Seam: this user's other tab replaces the override after our read but
    // before the CAS; the stale submit must preserve that newer link's data.
    await raceHook("registration.updateDotaAccount.beforeLinkClaim");
    const linked = await prisma.$transaction(
      async (tx) => {
        if (expectedOverride != null) {
          // Separate unique indexes cannot prevent A.v2 = B.legacy. Check all
          // stored claims plus canonical Steam ownership before copying a
          // grandfathered override into v2.
          const collision = await tx.user.findFirst({
            where: {
              id: { not: user.id },
              ...dotaAccountClaimWhere(expectedOverride),
            },
            select: { id: true },
          });
          if (collision) throw new DotaAccountCollisionError();
        } else if (verifiedAccountId != null) {
          // The current session's Steam OpenID proves ownership. Retire stale
          // claims on either stored column before publishing the canonical
          // derived identity.
          await retireStaleDotaAccountClaims(
            tx,
            user.steamId,
            verifiedAccountId,
          );
        }

        if (accountChanged) {
          // A league administrator's judgement belongs to this player and
          // survives a provider-account change. Clear only automatic medals.
          await tx.user.updateMany({
            where: {
              id: user.id,
              ...dotaAccountLinkSnapshot(linkedBefore),
              rankTierManual: false,
            },
            data: { rankTier: null },
          });
        }
        return tx.user.updateMany({
          where: { id: user.id, ...dotaAccountLinkSnapshot(linkedBefore) },
          data: {
            ...linkedAfter,
            ...(accountChanged
              ? {
                  fhUnavailable: null,
                  pubStats: null,
                  pubStatsAt: null,
                }
              : {}),
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    if (linked.count === 0 && !(await desiredLinkIsCurrent())) {
      return {
        error:
          "Your Dota account changed in another tab — reload to see the current link.",
      };
    }
  } catch (e) {
    // Map a stored/derived identity collision to actionable feedback instead
    // of a 500; newly submitted values never reach this point unless Steam
    // proves ownership or the value is a grandfathered override.
    if (
      e instanceof DotaAccountCollisionError ||
      isUniqueViolation(e)
    ) {
      return {
        error:
          "That Dota account is already linked elsewhere. Use the Steam account that owns it.",
      };
    }
    if (isSerializationConflict(e)) {
      // Two identical submits can race during the one-time legacy→v2 copy.
      // Treat the unique winner's exact state as success; a genuinely
      // different link still gets the stale-tab refusal.
      if (!(await desiredLinkIsCurrent())) {
        return {
          error:
            "Your Dota account changed in another tab — reload to see the current link.",
        };
      }
    } else {
      throw e;
    }
  }

  // Rule P (draft-room-version.ts): the draft room's lot card links the
  // nominee's Dota account. Before the OpenDota calls below.
  await publishDraftRoomChange();
  const linkMessage =
    expectedOverride == null
      ? raw
        ? "Steam account verified"
        : "Cleared — using Steam"
      : "Legacy account refreshed";
  let medal = "";
  if (accountId) {
    // Ownership/input validation and the guarded link mutation must finish
    // before this claim. A malformed, colliding, or stale-tab submission must
    // not consume the user's real OpenDota allowance. updateDotaAccount and
    // refreshRank intentionally share this per-user/account resource key.
    const claim = await claimProviderCooldown(
      "open-dota-profile",
      user.id,
      accountId,
    );
    if (claim !== "claimed") {
      refresh();
      return {
        message:
          claim === "cooldown"
            ? `${linkMessage} · OpenDota was refreshed recently; wait a minute before refreshing the medal again`
            : `${linkMessage} · couldn't safely start the OpenDota refresh; wait a minute and use Refresh my Steam & Dota info`,
      };
    }
    // The scouting snapshot rides the same moment (in parallel — independent
    // OpenDota calls). Same non-destructive rule as the medal below: a failed
    // fetch leaves the stored snapshot alone; the player can hit Refresh.
    const [result, pubResult] = await Promise.all([
      fetchRankTier(accountId),
      fetchPubStats(accountId),
    ]);
    if (pubResult.ok) {
      // WHERE re-asserts the override this snapshot was fetched under — a
      // second submit racing this one must not land the old account's data.
      await prisma.user.updateMany({
        where: { id: user.id, ...dotaAccountLinkSnapshot(linkedAfter) },
        data: {
          pubStats: JSON.stringify(pubResult.stats),
          pubStatsAt: new Date(),
        },
      });
    }
    if (result.ok) {
      // OpenDota answered — trust it for the (possibly new) account,
      // INCLUDING the null fhUnavailable case: the flag described the OLD
      // account, so on an account change "OpenDota didn't say" must reset to
      // unknown, or a once-private player keeps the danger banner forever on
      // a fresh public account.
      await prisma.user.updateMany({
        where: { id: user.id, ...dotaAccountLinkSnapshot(linkedAfter) },
        data: {
          fhUnavailable: result.fhUnavailable,
        },
      });
      await prisma.user.updateMany({
        where: {
          id: user.id,
          ...dotaAccountLinkSnapshot(linkedAfter),
          rankTierManual: false,
        },
        data: { rankTier: result.rankTier },
      });
      medal = result.rankTier ? ` · ${rankMedalName(result.rankTier)}` : "";
    } else {
      // Couldn't reach OpenDota — leave the stored medal alone rather than
      // wiping it; they can retry with "Refresh my Steam & Dota info".
      medal = " · couldn't fetch medal (wait a minute, then try Refresh)";
    }
    const current = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        dotaAccountIdV2: true,
        legacyDotaAccountId: true,
        rankTier: true,
        rankTierManual: true,
      },
    });
    if (!current || !sameDotaAccountLink(current, linkedAfter)) {
      refresh();
      return {
        error:
          "Your Dota account changed in another tab — reload to see the current link.",
      };
    }
    if (current.rankTierManual) {
      medal = ` · admin-set medal kept: ${rankMedalName(current.rankTier)}`;
    }
  } else {
    // No derivable account — clear any stale medal (and the private-data
    // flag + scouting snapshot, which belonged to the unlinked account).
    // A second account-link submit can land after the transition above but
    // before this cleanup. Keep the seam immediately beside the guarded write
    // so the old account's cleanup can never wipe the newer account's data.
    await raceHook("registration.updateDotaAccount.beforeClearMetadata");
    await prisma.user.updateMany({
      where: {
        id: user.id,
        ...dotaAccountLinkSnapshot(linkedAfter),
        rankTierManual: false,
      },
      data: { rankTier: null },
    });
    const cleared = await prisma.user.updateMany({
      where: { id: user.id, ...dotaAccountLinkSnapshot(linkedAfter) },
      data: {
        fhUnavailable: null,
        pubStats: null,
        pubStatsAt: null,
      },
    });
    if (cleared.count === 0) {
      refresh();
      return {
        error:
          "Your Dota account changed in another tab — reload to see the current link.",
      };
    }
  }

  refresh();
  return {
    message: linkMessage + medal,
  };
}

/** Re-fetch the current user's ranked medal from OpenDota. */
export async function refreshRank(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  return refreshOpenDotaProfileFor(user);
}

/** The OpenDota half: medal, public-data flag and the pub snapshot. */
async function refreshOpenDotaProfileFor(
  user: SessionUser,
): Promise<ActionResult> {
  const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
  if (!dbUser) return { error: "Sign in required" };
  const accountId = effectiveDotaAccountId(dbUser);
  if (!accountId) return { error: "Link your account first" };

  const claim = await claimProviderCooldown(
    "open-dota-profile",
    user.id,
    accountId,
  );
  if (claim === "cooldown") {
    return {
      error:
        "Your OpenDota profile was refreshed recently — wait about a minute before trying again.",
    };
  }
  if (claim === "unavailable") {
    return {
      error:
        "Couldn't safely start the OpenDota refresh — wait a minute and try again.",
    };
  }

  // The scouting snapshot refreshes on the same click (independent calls, in
  // parallel; a failed pub fetch never blocks the medal or vice versa).
  const [result, pubResult] = await Promise.all([
    fetchRankTier(accountId),
    fetchPubStats(accountId),
  ]);
  if (pubResult.ok) {
    // WHERE re-asserts the account the snapshot describes (the repo rule) —
    // an account relink committing mid-fetch must not inherit these figures.
    await prisma.user.updateMany({
      where: { id: user.id, ...dotaAccountLinkSnapshot(dbUser) },
      data: {
        pubStats: JSON.stringify(pubResult.stats),
        pubStatsAt: new Date(),
      },
    });
  }
  if (result.ok) {
    if (result.fhUnavailable !== null) {
      await prisma.user.updateMany({
        where: { id: user.id, ...dotaAccountLinkSnapshot(dbUser) },
        data: { fhUnavailable: result.fhUnavailable },
      });
    }
    await prisma.user.updateMany({
      where: {
        id: user.id,
        ...dotaAccountLinkSnapshot(dbUser),
        rankTierManual: false,
      },
      data: { rankTier: result.rankTier },
    });
  }
  const current = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      dotaAccountIdV2: true,
      legacyDotaAccountId: true,
      rankTier: true,
      rankTierManual: true,
    },
  });
  if (!current || !sameDotaAccountLink(current, dbUser)) {
    refresh();
    return {
      error:
        "Your Dota account changed in another tab — reload before refreshing it.",
    };
  }
  if (!result.ok) {
    // Don't wipe a stored medal because OpenDota was momentarily unreachable —
    // and if the pub half DID answer, say what actually happened rather than
    // claiming nothing changed (the admin-panel honesty rule).
    if (pubResult.ok) {
      refresh();
      return {
        message:
          "Scouting stats refreshed · couldn't fetch your medal (rate limited?) — wait a minute and try again",
      };
    }
    return {
      error: "Couldn't reach OpenDota (rate limited?) — wait a minute and try again",
    };
  }
  refresh();
  return {
    message: current.rankTierManual
      ? `Admin-set medal kept: ${rankMedalName(current.rankTier)} · OpenDota profile refreshed`
      : current.rankTier
        ? `Medal: ${rankMedalName(current.rankTier)}`
        : "No medal found — is your match data public?",
  };
}

/** Re-fetch the current user's Steam persona name + avatar. */
export async function refreshSteamProfile(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  return refreshSteamProfileFor(user);
}

/**
 * Settings' one refresh button: Steam name/avatar and the OpenDota medal,
 * public-data flag and scouting snapshot together. Each half keeps its own
 * cooldown claim and failure handling; the toast says what each one did.
 */
export async function refreshMyAccounts(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const [steam, dota] = await Promise.all([
    refreshSteamProfileFor(user),
    refreshOpenDotaProfileFor(user),
  ]);
  return mergeAccountRefresh(steam, dota);
}

async function refreshSteamProfileFor(
  user: SessionUser,
): Promise<ActionResult> {
  const claim = await claimProviderCooldown(
    "steam-profile",
    user.id,
    user.steamId,
  );
  if (claim === "cooldown") {
    return {
      error:
        "Your Steam profile was refreshed recently — wait about a minute before trying again.",
    };
  }
  if (claim === "unavailable") {
    return {
      error:
        "Couldn't safely start the Steam refresh — wait a minute and try again.",
    };
  }
  const profiles = await fetchSteamProfiles([user.steamId]);
  const p = profiles.get(user.steamId);
  if (!p) {
    return {
      error:
        "Couldn't refresh from Steam right now. Check that your Steam profile is public, wait a minute, and try again; ask an admin if it keeps failing.",
    };
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { name: p.name, avatar: p.avatar, profileUrl: p.profileUrl },
  });
  // Rule P: the inhouse room shows the name and avatar.
  await publishInhouseRoomChange();
  refresh();
  return { message: "Profile refreshed from Steam" };
}

/** Save (or clear) the player's Discord handle — how captains reach them. */
export async function updateDiscordName(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const normalized = normalizeDiscordName(str(formData, "discordName"));
  if (normalized === null) {
    return {
      error:
        "That doesn't look like a Discord username — copy the handle from your Discord profile (e.g. dendi_official)",
    };
  }
  // A linked account's handle is Discord's word, not the player's. The guard
  // must be ATOMIC with the write (updateMany conditioned on discordId null,
  // the Match.autoSyncedAt claim pattern) — a separate read-then-write would
  // let a concurrent OAuth callback land between the check and the update,
  // leaving a hand-typed handle wearing the verified ✓.
  const updated = await prisma.user.updateMany({
    where: { id: user.id, discordId: null },
    data: { discordName: normalized },
  });
  if (updated.count === 0) {
    return {
      error:
        "Your Discord is linked, so the handle comes from Discord — unlink it first to edit manually.",
    };
  }
  // Rule P (draft-room-version.ts): the draft room shows a nominee's handle.
  await publishDraftRoomChange();
  refresh();
  return {
    message: normalized
      ? `Discord handle saved — ${normalized}`
      : "Discord handle cleared",
  };
}

/** Remove the OAuth-verified Discord link (and the handle it set). */
export async function unlinkDiscord(
  _prev: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  // Read the snowflake BEFORE clearing it — unlinking has to take the ping
  // role with it. Leaving the role behind is the worst outcome this action
  // has: the player still gets pinged, and the toggle that turns it off is
  // rendered only for LINKED players, so they've just thrown away their own
  // off switch. That is precisely the un-opt-out-able ping the whole ping
  // design refuses to ship.
  const before = await prisma.user.findUnique({
    where: { id: user.id },
    select: { discordId: true },
  });
  await unlinkDiscordAccount(prisma, user.id);
  // Rule P (draft-room-version.ts): the draft room shows a nominee's handle;
  // before the role call below.
  await publishDraftRoomChange();

  let roleLeft = false;
  const previewReadOnly = !discordMutationsAllowed();
  if (before?.discordId && !previewReadOnly) {
    const [cfg, liveCfg] = await Promise.all([
      getRoleConfig(),
      getLivePingRoleConfig(),
    ]);
    // Best-effort, and it must not fail the unlink — the site half is done
    // either way. "not-a-member" means they'd already left the server, which
    // is a success for our purposes: nothing left to strip. Live Pings goes
    // too: its /me toggle also shows only to linked players.
    if (cfg) {
      const res = await setPingRole(before.discordId, false, cfg);
      roleLeft = res === "failed" || res === "forbidden";
    }
    if (liveCfg) {
      const res = await setLivePingRole(before.discordId, false, liveCfg);
      roleLeft = roleLeft || res === "failed" || res === "forbidden";
    }
  }

  refresh();
  return {
    message: previewReadOnly
      ? "Discord unlinked from this preview only — the live site, server membership, and Discord roles were not changed."
      : "Discord unlinked — your handle was removed from the site" +
        (roleLeft
          ? ". We couldn't remove your ping roles in Discord — take them off there, or the pings continue."
          : ""),
  };
}

/**
 * Self-serve opt-in to the inhouse ping role.
 *
 * Discord has no native self-assignable-role toggle — Onboarding is the only
 * built-in mechanism, and it's a whole server configuration to obtain one
 * checkbox. So the site grants the role itself, which it can do honestly
 * because `discordId` is OAuth-PROVEN: we are acting on an account the player
 * demonstrated they own, never on a typed handle.
 */
export async function setInhousePingOptIn(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  if (!discordMutationsAllowed()) {
    return {
      error:
        "Discord role changes are disabled in this preview so it cannot alter the live server.",
    };
  }
  const on = str(formData, "on") === "1";

  const me = await prisma.user.findUnique({
    where: { id: user.id },
    select: { discordId: true },
  });
  if (!me?.discordId) {
    return { error: "Link your Discord account first — then you can opt in." };
  }
  const cfg = await getRoleConfig();
  if (!cfg) {
    return { error: "Inhouse pings aren't set up yet — ask an admin." };
  }
  // Each press is a bot-token role write. A store failure lets the press
  // through: one extra write is better than a toggle that never works.
  let claimed = true;
  try {
    claimed = await claimThrottle(
      inhousePingToggleKey(user.id),
      INHOUSE_PING_TOGGLE_THROTTLE_SECONDS,
      Date.now(),
    );
  } catch {
    claimed = true;
  }
  if (!claimed) {
    return {
      error: "You just changed that — give it a few seconds, then try again.",
    };
  }

  const res = await setPingRole(me.discordId, on, cfg);
  revalidatePath("/me");
  if (res === "ok") {
    return {
      message: on
        ? "You'll get pinged when an inhouse queue is filling up."
        : "Pings off — you won't be notified about inhouse queues.",
    };
  }
  if (res === "not-a-member") {
    return {
      error:
        "You're not in the league's Discord server — join it first, then try again.",
    };
  }
  if (res === "forbidden") {
    // The bot's role sits below the ping role, so Discord refuses. Retrying
    // never fixes this; say what's actually wrong so an admin can move it.
    return {
      error:
        "Discord wouldn't let us change that role. An admin needs to move the bot's role above the ping role.",
    };
  }
  return { error: "Discord didn't respond — try again in a moment." };
}
