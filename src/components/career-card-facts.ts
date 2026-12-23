import type { CareerView } from "@/lib/career-data";
import { heroById } from "@/lib/heroes";
import { formatPlayTime } from "@/lib/play-time";
import { pubSnapshotDate } from "@/lib/player-activity";
import { pickStandout } from "@/lib/profile-history";

const count = (n: number, word: string) => n.toLocaleString("en-US") + " " + word + (n === 1 ? "" : "s");
const record = (wins: number, losses: number) => wins + "W " + losses + "L";

type Highlight = { label: string; value: string; detail: string };

/** Public, labelled context for the foot of the picture. A pub win rate
 * and the ladder describe different games from the selected league season. */
function highlights({ activity, games, stats }: CareerView) {
  const out: Highlight[] = [];
  const pubs = activity?.pubs;
  if (pubs) {
    const hero = pubs.signature && heroById(pubs.signature.heroId);
    const played = hero && pubs.signature
      ? "All-time most played · " + hero.name + " (" + count(pubs.signature.games, "game") + ")" : "";
    const label = "Pubs · " + pubSnapshotDate(pubs.checkedAt);
    if (pubs.games && pubs.winRate != null) {
      out.push({ label, value: pubs.winRate + "% win rate · last " + pubs.games,
        detail: played || record(pubs.wins, pubs.losses) });
    } else if (pubs.scoutGames) {
      // Turbo-only accounts have a mode breakdown but no W/L window.
      out.push({ label, value: pubs.turbo ? pubs.turbo + " Turbo in last " + pubs.scoutGames
        : count(pubs.scoutGames, "recent game"), detail: played });
    }
  }
  const ladders = [
    { ladder: activity?.inhouse, label: "Inhouse 5v5 · All time", mvps: activity?.inhouse?.mvps },
    { ladder: activity?.duels, label: "Inhouse 1v1 mid · All time", mvps: null },
  ];
  for (const { ladder, label, mvps } of ladders) {
    if (!ladder || out.length >= 2) continue;
    const hero = ladder.signature && heroById(ladder.signature.heroId);
    const detail = [
      hero ? "Most played · " + hero.name : null,
      mvps ? count(mvps, "MVP") : null,
      ladder.durationSecs ? formatPlayTime(ladder.durationSecs) + " played" : null,
    ].filter(Boolean).slice(0, 2);
    out.push({
      label,
      value: record(ladder.wins, ladder.losses) + " · " + ladder.winRate + "% win rate",
      detail: detail.join("  /  ") || count(ladder.games, "game"),
    });
  }
  // Keep the same space useful for league-only players, even after one game.
  const best = out.length < 2 && pickStandout(games);
  if (best) {
    const { stat, won, mvp } = best;
    const hero = heroById(stat.heroId);
    out.push({
      label: "Standout game" + (mvp ? " · Match MVP" : ""),
      value: [stat.kills, stat.deaths, stat.assists].join(" / ") + " KDA",
      detail: [hero?.name, won ? "Win" : "Loss", stat.gpm ? Math.round(stat.gpm) + " GPM" : null]
        .filter(Boolean).join(" · "),
    });
  }
  if (out.length < 2 && stats.games) {
    const detail = [
      stats.heroDamage ? Math.round(stats.heroDamage).toLocaleString("en-US") + " hero damage" : null,
      stats.heroHealing ? Math.round(stats.heroHealing).toLocaleString("en-US") + " healing" : null,
      stats.lastHits ? count(Math.round(stats.lastHits), "last hit") : null,
    ].filter(Boolean).slice(0, 2);
    out.push({ label: "League totals", value: count(stats.kills, "kill") + " · " + count(stats.assists, "assist"),
      detail: detail.join(" · ") || count(stats.games, "game") });
  }
  return out;
}

/** Keep the rendered PNG, its accessible description and the Discord
 * caption in sync without sending source records or asset URLs to the client. */
export function careerCardFacts(view: CareerView) {
  const { stats: s, activity, titles, badges } = view;
  const favorite = activity?.favoriteHeroId ? heroById(activity.favoriteHeroId) : null;
  const signature = s.signature && heroById(s.signature.heroId);
  const hero = signature ?? favorite;
  const heroLabel = signature && s.signature
    ? (s.signature.games === 1 ? "League pick" : "Most played in league") + " · " +
      record(s.signature.wins, s.signature.games - s.signature.wins)
    : "Signup favorite";
  const metrics = s.games ? [
    ["League record", record(s.wins, s.losses)],
    ["Win rate", s.winRate + "%"],
    ["KDA", s.kda?.toFixed(1) ?? "—"],
    s.killParticipation != null ? ["Kill participation", s.killParticipation + "%"]
      : ["Heroes", String(s.heroes)],
    s.durationSecs ? ["League time", formatPlayTime(s.durationSecs)] : ["Games", String(s.games)],
  ] : [];
  const honors = [
    titles ? count(titles, "title") : null,
    s.mvps ? count(s.mvps, "Match MVP") : null,
    ...badges.filter(b => b.key !== "mvp").map(b => (b.count > 1 ? b.count + "x " : "") + b.label),
  ].filter(Boolean).slice(0, 3).join(" · ");
  const ribbon = honors || (s.games ? count(s.games, "league game") + " · " + s.heroes + (s.heroes === 1 ? " hero" : " heroes") : "");
  const teams = Array.from(new Set(view.teams.map(t => t.teamName))).join(" / ");
  const subtitle = favorite && signature ? "Signup favorite · " + favorite.name : teams;
  return { hero, heroLabel, signature, subtitle, metrics, ribbon, highlights: highlights(view) };
}
