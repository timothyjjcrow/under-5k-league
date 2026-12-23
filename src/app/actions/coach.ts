"use server";

import { requireUser } from "@/lib/auth";
import { refreshCoachReplay } from "@/lib/coach-refresh";

export async function checkCoachReplay(gameId: string) {
  try {
    const user = await requireUser();
    return await refreshCoachReplay(user.id, gameId);
  } catch {
    return { ok: false, message: "Unable to check this game. Sign in and try again later." };
  }
}
