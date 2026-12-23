import { careerPath, type CareerView } from "@/lib/career-data";
import { escapeDiscordText } from "@/lib/discord-escape";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { careerCardFacts } from "./career-card-facts";
import { CareerCardPreview } from "./career-card-preview";

export function careerCardPath(id: string, seasonId?: string | null) {
  return careerPath(id) + "/card" + (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

/** Only public share text and relative links reach the interactive preview.
 * In particular no player rows, account identifiers or avatars are passed. */
export function CareerCard({ view }: { view: CareerView }) {
  const { player, label, seasonId, stats, titles } = view;
  const { signature, hero, heroLabel, subtitle, metrics, ribbon, highlights } = careerCardFacts(view);
  const record = stats.games
    ? [stats.wins + "W " + stats.losses + "L",
      ...(stats.kda === null ? [] : [stats.kda.toFixed(1) + " KDA"]),
      stats.mvps + (stats.mvps === 1 ? " MVP" : " MVPs")]
    : ["No league games recorded"];
  if (titles) record.push(titles === 1 ? "1 title" : titles + " titles");
  if (signature) record.push(signature.name);
  const caption = [
    "**" + escapeDiscordText(player.name, 80) + "** · " + escapeDiscordText(label, 80),
    record.join(" · "),
    ...highlights.map(h => h.label + " · " + h.value),
  ].join("\n");
  const src = careerCardPath(player.id, seasonId);
  const slug = player.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  const league = LEAGUE_CONFIG.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28);
  const file = [league, LEAGUE_CONFIG.region, slug || "player", seasonId ? "season" : "career"].join("-") + ".png";
  const alt = [player.name, label, subtitle, ribbon];
  if (signature && stats.signature) alt.push("Most played hero " + signature.name + " in " + stats.signature.games +
    (stats.signature.games === 1 ? " game" : " games") + ", " + stats.signature.wins + " won");
  else if (hero) alt.push(heroLabel + " " + hero.name);
  if (!metrics.length) alt.push("No league games recorded");
  for (const [name, value] of metrics) alt.push(name + " " + value);
  for (const h of highlights) alt.push(h.label, h.value, h.detail);
  return <CareerCardPreview key={src} src={src} filename={file} caption={caption}
    path={careerPath(player.id, seasonId)}
    alt={alt.filter(Boolean).join(" · ")} />;
}
