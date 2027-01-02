"use server";

// League bans, for admins and moderators (league-ban-service.ts has the
// rules): the session, the form, the Discord posts after the commit, the log
// and the toast. A ban is never announced; only the people who must act are
// told: whoever loses a standin, and the captains whose request closes.

import type { ActionResult } from "@/lib/action-result";
import { logAdminAction } from "@/lib/admin-log";
import { MATCH_PHASE } from "@/lib/constants";
import { sendDiscordMessage, standinRemovedMessage } from "@/lib/discord";
import { mentionsOf } from "@/lib/discord-mentions";
import { str } from "@/lib/form";
import {
  inhouseBanLogSummary,
  inhouseBanSavedMessage,
  type InhouseBanRoleOutcome,
} from "@/lib/inhouse-ban";
import { banInhousePlayer, giveInhouseBanRole } from "@/lib/inhouse-ban-service";
import {
  leagueBanLogSummary,
  leagueBanSavedMessage,
  parseLeagueBanForm,
} from "@/lib/league-ban";
import {
  banLeaguePlayer,
  liftLeagueBan,
  type LeagueBanSaved,
} from "@/lib/league-ban-service";
import { isPlayoffPhase } from "@/lib/league-lifecycle";
import { standinRequestCancellations } from "@/lib/standin-service";
import { refresh, staffOrError } from "./admin-shared";

export async function banFromLeague(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const staff = await staffOrError("bans");
  if ("error" in staff) return staff;
  const parsed = parseLeagueBanForm(formData);
  if (!parsed.ok) return { error: parsed.error };
  const { input } = parsed;
  const saved = await banLeaguePlayer(staff, input);
  if (!saved.ok) return { error: saved.error };
  await logAdminAction({
    action: "banFromLeague",
    summary: leagueBanLogSummary({ ...saved, reason: input.reason }),
    seasonId: saved.activeSeasonId,
  });
  await tellTeams(saved);

  let inhouse = "";
  if (input.inhouse) {
    const ban = await banInhousePlayer(staff, {
      userId: input.userId,
      length: input.inhouse,
      reason: input.reason,
    });
    if (ban.ok) {
      let role: InhouseBanRoleOutcome;
      try {
        role = await giveInhouseBanRole(ban.banId, ban.discordId);
      } catch {
        role = "failed";
      }
      await logAdminAction({
        action: "banFromInhouse",
        summary: inhouseBanLogSummary({
          name: ban.name,
          endsAt: ban.endsAt,
          reason: input.reason,
        }),
      });
      inhouse = ` ${inhouseBanSavedMessage({ ...ban, role })}`;
    } else {
      inhouse = ` The inhouse ban wasn't saved: ${ban.error}`;
    }
  }
  refresh();
  return { message: `${leagueBanSavedMessage(saved)}${inhouse}` };
}

/** Best-effort: the ban has committed whatever these posts do. */
async function tellTeams(saved: LeagueBanSaved): Promise<void> {
  try {
    for (const a of saved.cancelledBookings) {
      const home = a.teamId === a.match.homeTeamId;
      const team = home ? a.match.homeTeam : a.match.awayTeam;
      if (!team || !a.match.homeTeam || !a.match.awayTeam) continue;
      await sendDiscordMessage(
        standinRemovedMessage({
          standinName: saved.name,
          teamName: team.name,
          homeName: a.match.homeTeam.name,
          awayName: a.match.awayTeam.name,
          week: a.match.week,
          isPlayoff: isPlayoffPhase(a.match.phase),
          isTiebreaker: a.match.phase === MATCH_PHASE.TIEBREAKER,
          reason: "STANDIN_BANNED",
        }),
        // The captain is the one who has to find somebody else.
        mentionsOf([team.captain.discordId]),
      );
    }
    for (const a of saved.released?.standDowns ?? []) {
      await sendDiscordMessage(
        standinRemovedMessage({
          standinName: a.standin.name,
          teamName: saved.released!.teamName,
          homeName: a.match.homeTeam.name,
          awayName: a.match.awayTeam.name,
          week: a.match.week,
          isPlayoff: isPlayoffPhase(a.match.phase),
          isTiebreaker: a.match.phase === MATCH_PHASE.TIEBREAKER,
          reason: "PLAYER_RELEASED",
        }),
        mentionsOf([a.standin.discordId]),
      );
    }
    for (const post of [
      ...(await standinRequestCancellations(saved.cancelledRequests, "STANDIN_LEFT")),
      ...(await standinRequestCancellations(
        saved.released?.closedRequests ?? [],
        "PLAYER_RELEASED",
      )),
    ]) {
      await sendDiscordMessage(post.announcement, post.mentions);
    }
  } catch {
    console.error("[banFromLeague] DISCORD_POSTS_FAILED");
  }
}

/** Lift a league ban early. */
export async function liftBanFromLeague(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const staff = await staffOrError("bans");
  if ("error" in staff) return staff;
  const lifted = await liftLeagueBan(staff, str(formData, "banId"));
  if (!lifted.ok) return { error: lifted.error };
  await logAdminAction({
    action: "liftBanFromLeague",
    summary: `Lifted ${lifted.name}'s league ban`,
  });
  refresh();
  return {
    message: `${lifted.name}'s league ban is lifted. They can sign up again from their Settings page; an inhouse ban is separate.`,
  };
}
