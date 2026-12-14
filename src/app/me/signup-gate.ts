import type { SignupDiscordPolicy } from "@/lib/signup-discord";

export type SignupGate = "none" | "link" | "linked" | "membership";

/** The checklist only owns the Discord controls and callback when it renders.
 * In the offseason or a paused rejoin they belong on the account card. */
export function accountSignupGate(input: {
  hasSeason: boolean;
  registrationClosed: boolean;
  rejoinPaused: boolean;
  judged: boolean;
  linked: boolean;
  policy: SignupDiscordPolicy;
}): SignupGate {
  if (!input.hasSeason || input.registrationClosed || input.rejoinPaused) return "none";
  if (!input.judged || !input.policy.linkRequired) return "none";
  if (!input.linked) return "link";
  return input.policy.membershipCheckable ? "membership" : "linked";
}
