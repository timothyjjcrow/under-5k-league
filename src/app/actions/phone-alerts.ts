"use server";

import { revalidatePath, updateTag } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import {
  choosePhoneAlerts, phoneAlertsAllowed, removePhone, savePhone, sendFirstPhoneAlert,
} from "@/lib/phone-alert-service";
import { isPhoneAlertOption, phoneLabel } from "@/lib/phone-alerts";
import { rememberThisPhone, thisPhoneId } from "@/lib/phone-cookie";
import { rateLimit } from "@/lib/rate-limit";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";
import { actionErrorMessage } from "@/lib/user-facing-error";
import { pushTarget } from "@/lib/web-push";
import { headers } from "next/headers";

type Result = { ok: true } | { ok: false; error: string };
const no = (error: string): Result => ({ ok: false, error });
const TRY_AGAIN = "Couldn't save that. Check your connection and try again.";

async function actor(): Promise<string | null> {
  const user = await getSessionUser();
  return user && rateLimit("phone-alerts:" + user.id, { limit: 20, windowMs: 60_000 }, Date.now()).allowed
    ? user.id : null;
}

/** The worker sleeps until the next alert it knows of; a phone can add one. */
function changed() {
  updateTag(AUTOMATION_GATE_TAG);
  revalidatePath("/me/notifications");
}

export async function turnOnPhoneAlerts(subscription: unknown): Promise<Result> {
  const userId = await actor();
  if (!userId) return no(SIGN_IN_REQUIRED);
  const target = pushTarget(subscription);
  if (!target) return no("This browser's alerts aren't supported yet. Discord will still reach you.");
  try {
    const label = phoneLabel((await headers()).get("user-agent") ?? "");
    const phone = await savePhone(userId, target, label);
    // A first alert proves the whole way works, or says at once that it doesn't.
    if (phoneAlertsAllowed() && !await sendFirstPhoneAlert(phone.id)) {
      await removePhone(phone.id, userId);
      return no("We couldn't reach this phone. Try again in a minute.");
    }
    await rememberThisPhone(phone.id);
  } catch (error) {
    return no(actionErrorMessage(error, TRY_AGAIN, "phoneAlerts.turnOn"));
  }
  changed();
  return { ok: true };
}

export async function choosePhoneAlert(option: string, on: boolean): Promise<Result> {
  const userId = await actor();
  if (!userId) return no(SIGN_IN_REQUIRED);
  if (!isPhoneAlertOption(option) || typeof on !== "boolean") return no(TRY_AGAIN);
  try {
    const id = await thisPhoneId();
    if (!id || !await choosePhoneAlerts(userId, id, { [option]: on }))
      return no("This phone is no longer signed up. Turn alerts on again.");
  } catch (error) {
    return no(actionErrorMessage(error, TRY_AGAIN, "phoneAlerts.choose"));
  }
  changed();
  return { ok: true };
}

/** Turn off this phone, or one of the player's others by its id. */
export async function turnOffPhoneAlerts(id?: string): Promise<Result> {
  const userId = await actor();
  if (!userId) return no(SIGN_IN_REQUIRED);
  try {
    const phone = typeof id === "string" ? id : await thisPhoneId();
    // Already gone is what they asked for.
    if (phone) await removePhone(phone, userId);
  } catch (error) {
    return no(actionErrorMessage(error, TRY_AGAIN, "phoneAlerts.turnOff"));
  }
  changed();
  return { ok: true };
}
