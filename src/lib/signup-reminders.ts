// Pure clipboard previews. Do not import the guild or returning-player
// services here. The browser gets just the names and linkage already loaded.
import { discordChaseMessage, type DiscordReachFunnel, type ReachPlayer } from "./discord-reach";
import { returningReminderParts, type ReturningPlayers } from "./returning-players";

// Keep short lists together. Rebuild longer messages with their instructions
// and action links in every part. Never split through a name or a mention.
function drafts<T>(items: T[], render: (group: T[]) => string | null): string[] {
  if (!items.length) return [];
  const message = render(items);
  if (!message) return [];
  if (items.length === 1 || message.length <= 1950) return [message];
  const mid = Math.ceil(items.length / 2);
  return [...drafts(items.slice(0, mid), render), ...drafts(items.slice(mid), render)];
}

export function returningDrafts(
  players: ReturningPlayers,
  opts: Parameters<typeof returningReminderParts>[1],
  mention: boolean,
) {
  const people = players.notBack.map(p => ({ ...p, discordId: mention ? p.discordId : null }));
  const { head, tags } = returningReminderParts({ ...players, notBack: people }, opts);
  return drafts(tags, group => `${head}\n${group.join(", ")}`);
}

type Recipient =
  | { group: "missing" | "pending"; player: ReachPlayer }
  | { group: "unlinked"; player: string };

export type ReachAudience = Recipient["group"] | "all";

export function chaseDrafts(
  reach: DiscordReachFunnel,
  opts: Parameters<typeof discordChaseMessage>[1],
  audience: ReachAudience,
) {
  const names: Recipient[] = [
    ...(reach.guild?.missingNames ?? []).map(player => ({ group: "missing" as const, player })),
    ...(reach.guild?.pendingNames ?? []).map(player => ({ group: "pending" as const, player })),
    ...reach.unlinkedNames.map(player => ({ group: "unlinked" as const, player })),
  ];
  return drafts(names.filter(p => audience === "all" || p.group === audience), list => {
    const missingNames = list.flatMap(p => p.group === "missing" ? [p.player] : []);
    const pendingNames = list.flatMap(p => p.group === "pending" ? [p.player] : []);
    const unlinkedNames = list.flatMap(p => p.group === "unlinked" ? [p.player] : []);
    const message = discordChaseMessage({
      linked: reach.linked, registered: reach.linked + unlinkedNames.length, unlinkedNames,
      guild: reach.guild && {
        ...reach.guild, missingNames, missing: missingNames.length, pendingNames, pending: pendingNames.length,
      },
    }, opts);
    // Even a handle reading "here" is just an unverified destination in
    // this text. No clipboard message should be able to ping the server.
    return message?.replaceAll("linked @", "linked ＠") ?? null;
  });
}
