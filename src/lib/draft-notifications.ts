import { getWebhookUrl } from "./discord";
import { discordMutationsAllowed } from "./discord-mutation-policy";

/** Show the posting choice only where announcements are configured. No
 * outbound request or webhook secret is needed by the draft room. */
export async function draftChannelReady(): Promise<boolean> {
  return discordMutationsAllowed() && !!(await getWebhookUrl().catch(() => null));
}
