import { cookies } from "next/headers";
import { deploymentCookieName, expireHttpOnlyCookie } from "./cookie-policy";
import { removePhone } from "./phone-alert-service";

/**
 * Which signed-up phone this browser is, so Alerts can show its choices and
 * signing out can stop its alerts. It names a row and proves nothing: every
 * read and write also checks the signed-in account.
 */
const PHONE_COOKIE = deploymentCookieName("ggd2l_phone");

export async function thisPhoneId(): Promise<string | null> {
  return (await cookies()).get(PHONE_COOKIE)?.value || null;
}

export async function rememberThisPhone(id: string) {
  (await cookies()).set(PHONE_COOKIE, id, {
    httpOnly: true, sameSite: "lax", path: "/",
    secure: process.env.NODE_ENV === "production", maxAge: 400 * 86_400,
  });
}

/** Sign-out: a phone handed to someone else must not keep ringing for you. */
export async function forgetThisPhone() {
  const id = await thisPhoneId();
  if (!id) return;
  // Signing out must work even when this can't be reached.
  await removePhone(id).catch(() => {});
  expireHttpOnlyCookie(await cookies(), PHONE_COOKIE);
}
