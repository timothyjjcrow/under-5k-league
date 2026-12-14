import { escapeDiscordText } from "@/lib/discord-escape";
import { standinOfferPath } from "@/lib/standin-offer";

/** Only public fixture details belong in a message anyone can forward. */
export type StandinShare = {
  teamName: string;
  opponentName: string;
  kickoffMs: number;
  seats: number;
};

export function standinMessage(
  game: StandinShare,
  origin: string,
  matchId: string,
  teamId: string,
) {
  // A pasted draft doesn't have a webhook's allowed_mentions protections.
  const safe = (name: string) => escapeDiscordText(name.replaceAll("@", "＠"), 80);
  const time = `<t:${Math.floor(game.kickoffMs / 1000)}:F>`;
  const help = game.seats === 1 ? "a standin" : `${game.seats} standins`;
  return [
    `${safe(game.teamName)} needs ${help} against ${safe(game.opponentName)} · ${time}`,
    "Available? Open the game and tap Accept. The captain confirms the lineup.",
    `<${origin}${standinOfferPath(matchId, teamId)}>`,
  ].join("\n");
}
