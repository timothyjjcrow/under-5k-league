import { createHash } from "node:crypto";

// Domain identities for posts whose recipients or request can go stale while
// the webhook is down. Keep contact details out of the queue's dedupe keys.
function fingerprint(id: string): string {
  return createHash("sha256").update(id).digest("base64url").slice(0, 10);
}

function audience(ids: readonly string[]): string {
  return ids.map(fingerprint).sort().join(".");
}

export function checkinAudienceKey(
  teamId: string,
  captainId: string,
  scheduleRevision: number,
  waitingIds: readonly string[],
  nowMs: number,
): string {
  // The group already carries the match id. Fingerprint the side and its
  // captain together, so even a ten-seat roster fits the 190-char limit.
  // For larger custom rosters require an unchanged list on delivery.
  const who = audience(waitingIds);
  const list = waitingIds.length <= 10 ? who : `=${fingerprint(who)}`;
  return `v1:${scheduleRevision}:${nowMs}:${fingerprint([teamId, captainId].join(":"))}:${list}`;
}

export function sameCheckinSide(teamId: string, captainId: string, side: string) {
  return fingerprint([teamId, captainId].join(":")) === side;
}

export function remainingCheckins(ids: readonly string[], list: string) {
  if (list.startsWith("=")) {
    return fingerprint(audience(ids)) === list.slice(1) ? [...ids] : [];
  }
  const original = new Set(list.split("."));
  return ids.filter((id) => original.has(fingerprint(id)));
}

export function rsvpNoticeKey(input: {
  matchId: string;
  teamId: string;
  revision: number;
  userId: string;
  status: "IN" | "OUT";
  nowMs: number;
  released: { replacingUserId: string | null } | null;
}) {
  const { matchId, teamId, revision, userId, status, nowMs, released } = input;
  const seat = released ? `:${released.replacingUserId ?? "-"}` : "";
  return `rsvp:${matchId}:${teamId}:${revision}:${userId}:${status}:${nowMs}${seat}`;
}

export const readyCheckNoticeKey = (requestId: string) => `ready-check:${requestId}`;
export const matchTimeNoticeKey = (matchId: string, revision: number) =>
  `match-time:${matchId}:${revision}`;
export const standinRequestNoticeKey = (requestId: string, captainId: string, revision: number) =>
  `standin-request:${requestId}:${captainId}:${revision}`;
export const standinBookingNoticeKey = (assignmentId: string, revision: number) =>
  `standin-booked:${assignmentId}:${revision}`;
export const standinRemovalNoticeKey = (
  assignment: { id: string; matchId: string; teamId: string; standinUserId: string },
) => `standin-removed:${assignment.matchId}:${assignment.teamId}:${assignment.standinUserId}:${assignment.id}`;
export const standinOfferNoticeKey = (
  matchId: string, teamId: string, revision: number,
  captainId: string, volunteerId: string, nowMs: number,
) => `standin-offer:${matchId}:${teamId}:${revision}:${captainId}:${volunteerId}:${nowMs}`;

export function captainNotice(key: string | null) {
  if (!key) return null;
  const [kind, id, a, b, c, d, e, seat] = key.split(":");
  switch (kind) {
    case "rsvp":
      return {
        kind, matchId: id, teamId: a, revision: Number(b), userId: c,
        status: d, nowMs: Number(e), releasedSeat: seat,
      } as const;
    case "checkin-nudge":
      // Legacy nudges ended in an opaque UUID and retain their expiry rules.
      return a === "v1"
        ? { kind, matchId: id, revision: Number(b), nowMs: Number(c), side: d, list: e } as const
        : null;
    case "ready-check":
      return { kind, requestId: id } as const;
    case "scrim-posted":
    case "scrim-claimed":
      return { kind, scrimId: id } as const;
    case "match-time":
      return { kind, matchId: id, revision: Number(a) } as const;
    case "standin-request":
      return { kind, requestId: id, captainId: a, revision: Number(b) } as const;
    case "standin-booked":
      return { kind, assignmentId: id, revision: Number(a) } as const;
    case "standin-removed":
      return { kind, matchId: id, teamId: a, standinUserId: b } as const;
    case "standin-offer":
      return {
        kind, matchId: id, teamId: a, revision: Number(b), captainId: c,
        volunteerId: d, nowMs: Number(e),
      } as const;
    default:
      return null;
  }
}

export type CaptainNotice = NonNullable<ReturnType<typeof captainNotice>>;
