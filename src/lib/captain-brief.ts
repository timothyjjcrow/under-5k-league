import { escapeDiscordText } from "./discord-escape";
import { LEAGUE_GAME_MODE } from "./constants";
import { LEAGUE_CONFIG } from "./league-config";
import { seriesLobbyRule } from "./match-hosting";

/** No private roster responses, IDs, contact details or lobby credentials. */
export function captainBrief(fixture: {
  home: string;
  away: string;
  host: string;
  kickoffMs: number;
  bestOf: number;
}) {
  // A user pasting the draft has no webhook mention allowlist.
  const safe = (s: string) => escapeDiscordText(s.replaceAll("@", "＠"), 80);
  return [
    `**${safe(fixture.home)} vs ${safe(fixture.away)}** · <t:${Math.floor(fixture.kickoffMs / 1000)}:F>`,
    `${safe(fixture.host)} hosts · ${LEAGUE_CONFIG.gameServerRegion} · ${LEAGUE_GAME_MODE.name}`,
    seriesLobbyRule(fixture.bestOf),
    "Please check in on the match page so we can arrange cover if needed.",
  ].join("\n");
}
