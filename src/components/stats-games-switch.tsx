import { LinkSwitch } from "@/components/link-switch";

export type StatsGames = "league" | "inhouse";

/**
 * League games or inhouse games, on the Stats pages that have both. Each side
 * is its own address (`?games=inhouse`), and the two are never added together.
 */
export function StatsGamesSwitch({ path, games }: { path: string; games: StatsGames }) {
  return (
    <LinkSwitch label="Games counted" current={games} options={[
      { key: "league", label: "League", href: path },
      { key: "inhouse", label: "Inhouse", href: `${path}?games=inhouse` },
    ]} />
  );
}
