import type { CareerView } from "@/lib/career-data";
import { heroById } from "@/lib/heroes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { drawOgImage, fetchOgImage, loadLeagueEmblem } from "@/lib/og-assets";
import { initials } from "@/lib/utils";
import { ogEmblem } from "./og-card";

const gold = "#ffca65";
const silver = "#afc1d8";

// Keep the picture to glyphs in bundled Oswald. next/og can otherwise make
// outbound requests for each unsupported emoji or script in a display name.
// The original name stays intact on the profile and in Discord copy.
function print(raw: string, fallback: string) {
  const plain = raw.slice(0, 256).normalize("NFKC")
    .replace(/[^ -~\u00b0-\u017f\u0400-\u045f\u2013-\u2014\u2018-\u201a\u201c-\u201e\u2026]/gu, " ")
    .replace(/\s+/g, " ").trim();
  return plain || fallback;
}

function line(width: number, fontSize: number) {
  return {
    display: "block", maxWidth: width, lineClamp: 1, wordBreak: "break-word", textOverflow: "ellipsis",
    overflow: "hidden", fontSize, fontWeight: 600, lineHeight: 1.18,
  } as const;
}

type ArtworkProps = { view: CareerView; avatar: string | null; logo: string | null };

export function CareerCardArt({ view, avatar, logo }: ArtworkProps) {
  const { player, label, stats, titles, teams } = view;
  const emblem = ogEmblem(logo, LEAGUE_CONFIG.region === "eu");
  const name = print(player.name, "Player");
  const tag = print(label, "Season");
  const titleText = titles === 1 ? "TITLE" : "TITLES";
  const hero = stats.signature && heroById(stats.signature.heroId);
  const teamNames = Array.from(new Set(teams.map(t => t.teamName)));
  const sub = hero && stats.signature
    ? "Most played   /   " + hero.name + "   /   " + stats.signature.games + (stats.signature.games === 1 ? " game" : " games")
    : print(teamNames.join(" / "), "League player");
  const count = titles || (stats.games ? stats.heroes : teamNames.length);
  const countLabel = titles ? titleText : stats.games ? (count === 1 ? "HERO" : "HEROES")
    : count === 1 ? "TEAM" : "TEAMS";
  const metrics = [
    ["GAME RECORD", stats.wins + "W " + stats.losses + "L"],
    ["WIN RATE", stats.winRate == null ? "-" : stats.winRate + "%"],
    ["KDA", stats.kda == null ? "-" : stats.kda.toFixed(1)],
    ["MATCH MVPs", stats.mvps.toString()],
  ];
  const nameSize = Math.max(48, Math.min(97, Math.round(1090 / Math.max(1, name.length))));
  return (
    <div style={{
      width: 1200, height: 630, display: "flex", flexDirection: "column", overflow: "hidden",
      backgroundImage: "linear-gradient(115deg, #243149, #101829 58%, #122138)", color: "#f8faff",
      fontFamily: "Oswald", position: "relative",
    }}>
      <div style={{ display: "flex", position: "absolute", top: 0, left: 0, width: 1200, height: 630,
        backgroundImage: "radial-gradient(circle at 8% 26%, rgba(182,52,49,0.55), rgba(27,17,22,0) 48%)" }} />
      {[1010, 1088, 1166].map((left, i) => (
        <div key={left} style={{ display: "flex", position: "absolute", top: -165, left,
          width: 48, height: 880, transform: "rotate(27deg)", backgroundColor: i === 1 ? "#ffffff0e" : "#ffffff07" }} />
      ))}
      <div style={{ display: "flex", height: 127, margin: "0 54px", alignItems: "center",
        justifyContent: "space-between", borderBottom: "2px solid #ffffff33" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          {emblem && (
            // eslint-disable-next-line @next/next/no-img-element -- Satori draws data URIs
            <img src={emblem.src} width={emblem.width} height={emblem.height} alt=""
              style={{ marginRight: 20, borderRadius: emblem.radius }} />
          )}
          <div style={{ ...line(385, 38), letterSpacing: 1 }}>{print(LEAGUE_CONFIG.name, "League")}</div>
        </div>
        <div style={{ ...line(570, 36), color: gold }}>{tag}</div>
      </div>
      <div style={{ display: "flex", height: 288, margin: "0 54px", alignItems: "center" }}>
        <div style={{
          display: "flex", width: 196, height: 196, justifyContent: "center", alignItems: "center",
          backgroundImage: "linear-gradient(130deg, #623941, #141f36)", border: "4px solid " + gold,
          borderRadius: 30, color: gold, fontSize: 94, fontWeight: 600,
        }}>
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- bounded data URI, rendered in the PNG
            <img src={avatar} width={178} height={178} alt="" style={{ borderRadius: 22 }} />
          ) : print(initials(name), "P").slice(0, 2)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", width: 662, marginLeft: 38 }}>
          <div style={{ ...line(640, nameSize), lineClamp: 2, maxHeight: 2.36 * nameSize }}>{name}</div>
          <div style={{ ...line(640, sub.length > 37 ? 30 : 34), color: silver, fontWeight: 400, marginTop: 12 }}>{sub}</div>
        </div>
        <div style={{ display: "flex", width: 196, alignItems: "center", flexDirection: "column",
          borderLeft: "2px solid #ffffff33", color: gold }}>
          <span style={{ fontSize: 78, fontWeight: 600, lineHeight: 1.15 }}>{count}</span>
          <span style={{ fontSize: 26, letterSpacing: 3, marginTop: 8 }}>
            {countLabel}
          </span>
        </div>
      </div>
      <div style={{ height: 215, width: 1200, display: "flex", alignItems: "center", justifyContent: "center",
        backgroundColor: "#0b1120", borderTop: "3px solid " + gold }}>
        {stats.games === 0
          ? <span style={{ color: silver, fontSize: 42 }}>No league games recorded</span>
          : metrics.map(([title, value], i) => (
            <div key={title} style={{ width: i ? 264 : 354, display: "flex", flexDirection: "column",
              alignItems: "center", borderLeft: i ? "2px solid #ffffff25" : "none" }}>
              <span style={{ color: silver, fontSize: 27, letterSpacing: 2 }}>{title}</span>
              <span style={{ color: i === 1 ? "#72e9d2" : "#f8faff", fontSize: value.length > 8 ? 49 : 64,
                fontWeight: 600, lineHeight: 1.25, marginTop: 4 }}>{value}</span>
            </div>
          ))}
      </div>
    </div>
  );
}

export async function drawCareerCard(view: CareerView) {
  const [logo, avatar] = await Promise.all([loadLeagueEmblem(), fetchOgImage(view.player.avatarUrl)]);
  const png = await drawOgImage(<CareerCardArt view={view} logo={logo} avatar={avatar} />);
  // A malformed avatar should cost only the avatar.
  return png || !avatar ? png : drawOgImage(<CareerCardArt view={view} logo={logo} avatar={null} />);
}
