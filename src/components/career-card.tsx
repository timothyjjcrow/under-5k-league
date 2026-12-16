import { careerPath, type CareerView } from "@/lib/career-data";
import { escapeDiscordText } from "@/lib/discord-escape";
import { heroById } from "@/lib/heroes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { CareerCardPreview } from "./career-card-preview";

export function careerCardPath(id: string, seasonId?: string | null) {
  return careerPath(id) + "/card" + (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

/** Only public share text and relative links reach the interactive preview.
 * In particular no player rows, account identifiers or avatars are passed. */
export function CareerCard({ view }: { view: CareerView }) {
  const { player, label, seasonId, stats, titles } = view;
  const hero = stats.signature && heroById(stats.signature.heroId);
  const record = stats.games
    ? [stats.wins + "W " + stats.losses + "L",
      ...(stats.kda === null ? [] : [stats.kda.toFixed(1) + " KDA"]),
      stats.mvps + (stats.mvps === 1 ? " MVP" : " MVPs")]
    : ["No games recorded"];
  if (titles) record.push(titles === 1 ? "1 title" : titles + " titles");
  const caption = "**" + escapeDiscordText(player.name, 80) + "** · " +
    escapeDiscordText(label, 80) + "\n" + record.join(" · ");
  const src = careerCardPath(player.id, seasonId);
  const slug = player.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  const league = LEAGUE_CONFIG.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28);
  const file = [league, LEAGUE_CONFIG.region, slug || "player", seasonId ? "season" : "career"].join("-") + ".png";
  const alt = [player.name, label, ...record];
  if (stats.winRate !== null) alt.push(stats.winRate + "% win rate");
  if (hero && stats.signature) alt.push("Most played hero " + hero.name + " in " + stats.signature.games +
    (stats.signature.games === 1 ? " game" : " games"));
  if (stats.games && !titles) alt.push(stats.heroes + (stats.heroes === 1 ? " hero" : " heroes"));
  return <CareerCardPreview key={src} src={src} filename={file} caption={caption}
    path={careerPath(player.id, seasonId)}
    alt={alt.join(" · ")} />;
}
