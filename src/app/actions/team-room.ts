"use server";

import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { readRoom, saveRoom } from "@/lib/team-room-service";
import type { RoomEdit, RoomResult, RoomSection, RoomSnapshot } from "@/lib/team-room";

const denied = { ok: false, reason: "denied", error: "Sign in again to open the team room." } as const;
const busy = { ok: false, reason: "busy", error: "The team room couldn’t sync. Wait a moment and retry." } as const;

// Never return or log the exception. Database validation errors can contain
// a complete strategy, and a session may have expired between edits.
export async function getTeamRoom(viewerId: string, teamId: string, scope: string, cursor?: string):
  Promise<RoomResult<RoomSnapshot | null>> {
  let user;
  try { user = await requireUser(); } catch { return denied; }
  if (user.id !== viewerId) return denied;
  if (!rateLimit("room-read:" + user.id, { limit: 60, windowMs: 60_000 }, Date.now()).allowed) return busy;
  try {
    return await readRoom(teamId, user.id, scope, cursor);
  } catch { return busy; }
}

export async function saveTeamSection(viewerId: string, teamId: string, scope: string, section: RoomSection, revision: string, raw: string):
  Promise<RoomResult<RoomEdit>> {
  let user;
  try { user = await requireUser(); } catch { return denied; }
  if (user.id !== viewerId) return denied;
  if (!rateLimit("room-write:" + user.id, { limit: 75, windowMs: 60_000 }, Date.now()).allowed) return busy;
  try {
    return await saveRoom(teamId, user.id, scope, section, revision, raw);
  } catch { return busy; }
}
