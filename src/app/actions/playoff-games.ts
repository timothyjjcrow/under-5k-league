"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { parseBracketPicks } from "@/lib/bracket-pickem";
import { str } from "@/lib/form";
import { saveBracket, savePlayoffFive } from "@/lib/playoff-games-service";
import { actionErrorMessage } from "@/lib/user-facing-error";

/** The playoffs' own fantasy five: players on the teams in the bracket. */
export async function savePlayoffFiveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let user;
  try { user = await requireUser(); } catch { return { error: "Sign in required" }; }
  try {
    await savePlayoffFive(user.id, str(formData, "expectedSeasonId"), formData.getAll("picks").map(String));
  } catch (error) {
    return { error: actionErrorMessage(error, "Your five wasn't saved. Try again", "PLAYOFF_FIVE_SAVE") };
  }
  revalidatePath("/fantasy");
  revalidatePath("/");
  return { message: "Playoff five saved" };
}

/** Every series of the bracket, called before the first one starts. */
export async function saveBracketAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let user;
  try { user = await requireUser(); } catch { return { error: "Sign in required" }; }
  try {
    await saveBracket(user.id, str(formData, "expectedSeasonId"), parseBracketPicks(str(formData, "picks")));
  } catch (error) {
    return { error: actionErrorMessage(error, "Your bracket wasn't saved. Try again", "BRACKET_SAVE") };
  }
  revalidatePath("/pickem");
  revalidatePath("/");
  return { message: "Bracket saved" };
}
