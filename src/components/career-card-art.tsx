import type { CareerView } from "@/lib/career-data";
import { heroPortrait } from "@/lib/heroes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { drawOgImage, fetchOgImage, loadLeagueEmblem } from "@/lib/og-assets";
import { initials } from "@/lib/utils";
import { playerImageText as print } from "@/lib/player-image-text";
import { careerCardFacts } from "./career-card-facts";
import { ogEmblem } from "./og-card";

const gold = "#ffd378";
const silver = "#c4d2e6";
const mint = "#7af2d7";

function line(width: number, fontSize: number, lines = 1) {
  return {
    display: "block", maxWidth: width, maxHeight: lines * 1.2 * fontSize, lineClamp: lines,
    wordBreak: "break-word", textOverflow: "ellipsis", overflow: "hidden", fontSize, lineHeight: 1.2,
  } as const;
}

type ArtworkProps = {
  view: CareerView;
  avatar: string | null;
  logo: string | null;
  portrait?: string | null;
  facts?: ReturnType<typeof careerCardFacts>;
};

export function CareerCardArt({ view, avatar, logo, portrait, facts = careerCardFacts(view) }: ArtworkProps) {
  const { player, label } = view;
  const { hero, heroLabel, subtitle, ribbon, metrics, highlights } = facts;
  const emblem = ogEmblem(logo, LEAGUE_CONFIG.region === "eu");
  const name = print(player.name, "Player");
  const nameSize = Math.max(42, Math.min(84, Math.round(900 / name.length)));
  return (
    <div style={{
      width: 1200, height: 630, display: "flex", flexDirection: "column", overflow: "hidden",
      backgroundColor: "#0b1120", color: "#f8faff", fontFamily: "Oswald", fontWeight: 600,
    }}>
      <div style={{
        display: "flex", width: 1200, height: 318, position: "relative", overflow: "hidden",
        backgroundImage: "linear-gradient(115deg, #55213b, #101b33 49%, #214f6d)",
      }}>
        {portrait ? (
          // eslint-disable-next-line @next/next/no-img-element -- bounded, canonical hero data URI for Satori
          <img src={portrait} alt="" width={576} height={324} style={{ position: "absolute", right: 0, top: 0 }} />
        ) : [360, 288, 256, 196].map((size, i) => (
          <div key={size} style={{
            display: "flex", position: "absolute", left: 977 - size / 2, top: 109 - size / 2,
            width: size, height: size, transform: "rotate(45deg)", border: (i === 1 ? 9 : 3) + "px solid #83f3ed42",
          }} />
        ))}
        <div style={{
          display: "flex", position: "absolute", width: 1200, height: 318,
          backgroundImage: "linear-gradient(92deg, #461f38, #101b33 52%, #101b3300 76%)",
        }} />
        <div style={{
          display: "flex", position: "absolute", width: 1200, height: 318,
          backgroundImage: "linear-gradient(180deg, #0b112000 35%, #0b1120ed 97%)",
        }} />
        {[730, 754, 780].map((left, i) => (
          <div key={left} style={{
            display: "flex", position: "absolute", top: -60, left, width: i === 1 ? 14 : 3,
            height: 430, transform: "rotate(23deg)", backgroundColor: i === 1 ? "#ffd37840" : "#ffd37872",
          }} />
        ))}
        <div style={{ display: "flex", flexDirection: "column", marginLeft: 42 }}>
          <div style={{ display: "flex", alignItems: "center", height: 90 }}>
            {emblem && (
              // eslint-disable-next-line @next/next/no-img-element -- Satori draws data URIs
              <img src={emblem.src} alt="" width={emblem.width * 0.75} height={54}
                style={{ marginRight: 14, borderRadius: emblem.radius }} />
            )}
            <div style={{ ...line(310, 30), letterSpacing: 1 }}>{print(LEAGUE_CONFIG.name, "League")}</div>
            <div style={{ display: "flex", margin: "0 18px", width: 3, height: 27, backgroundColor: gold, transform: "rotate(16deg)" }} />
            <div style={{ ...line(329, 30), color: gold }}>{print(label, "Season")}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", height: 148 }}>
            <div style={{
              display: "flex", width: 132, height: 132, alignItems: "center", justifyContent: "center",
              backgroundImage: "linear-gradient(135deg, #78334b, #142039)", border: "3px solid " + gold,
              borderRadius: 24, color: gold, fontSize: 64,
            }}>
              {avatar ? (
                // eslint-disable-next-line @next/next/no-img-element -- bounded avatar data URI
                <img src={avatar} width={118} height={118} alt="" style={{ borderRadius: 17 }} />
              ) : print(initials(name), "P").slice(0, 2)}
            </div>
            <div style={{ display: "flex", flexDirection: "column", marginLeft: 26 }}>
              <div style={line(482, nameSize, nameSize <= 45 ? 2 : 1)}>{name}</div>
              {subtitle && !!highlights.length && (
                <div style={{ ...line(482, 28), color: silver, fontWeight: 400, marginTop: 7 }}>{print(subtitle, "")}</div>
              )}
            </div>
          </div>
          {ribbon && <div style={{ display: "flex", alignItems: "center", height: 72 }}>
            <div style={{ display: "flex", width: 16, height: 16, margin: "0 17px 0 5px", transform: "rotate(45deg)",
              backgroundColor: gold }} />
            <div style={{ ...line(585, ribbon.length > 33 ? 24 : 28), color: gold, letterSpacing: 1 }}>
              {ribbon.toUpperCase()}
            </div>
          </div>}
        </div>
        {hero && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", position: "absolute",
            bottom: 24, right: 42, textShadow: "0 2px 6px #07121f" }}>
            <div style={{ ...line(404, 24), color: gold, letterSpacing: 1 }}>{heroLabel.toUpperCase()}</div>
            <div style={line(408, hero.name.length > 14 ? 40 : 51)}>{hero.name}</div>
          </div>
        )}
      </div>
      <div style={{ display: "flex", width: 1200, height: 145, alignItems: "center", justifyContent: "center",
        borderTop: "3px solid " + gold, backgroundColor: "#0b1120" }}>
        {!metrics.length
          ? <span style={{ color: silver, fontSize: 43 }}>No league games recorded</span>
          : metrics.map(([title, value], i) => (
            <div key={title} style={{ display: "flex", width: [270, 210, 184, 277, 259][i], flexDirection: "column",
              alignItems: "center", borderLeft: i ? "2px solid #ffffff25" : "none" }}>
              <div style={{ ...line(245, 23), color: silver, letterSpacing: 1.5 }}>{title.toUpperCase()}</div>
              <div style={{ ...line(i === 2 ? 165 : 232, value.length > 8 ? 42 : 55), color: i === 1 ? mint : "#ffffff",
                marginTop: 5 }}>{value}</div>
            </div>
          ))}
      </div>
      <div style={{ width: 1200, height: 167, display: "flex", backgroundImage: "linear-gradient(105deg, #142d3a, #1a2540 51%, #2c2144)" }}>
        {highlights.map(({ label, value, detail }, i) => (
          <div key={label} style={{ display: "flex", flexDirection: "column", justifyContent: "center",
            width: 1200 / highlights.length, paddingLeft: 43, borderLeft: i ? "2px solid #ffffff24" : "none" }}>
            <div style={{ ...line(532, 24), color: i ? "#d3baff" : mint, letterSpacing: 2 }}>{label.toUpperCase()}</div>
            <div style={{ ...line(532, value.length > 25 ? 34 : 42), marginTop: 5 }}>{value}</div>
            {detail && <div style={{ ...line(532, detail.length > 44 ? 22 : 25), color: silver, fontWeight: 400, marginTop: 6 }}>{detail}</div>}
          </div>
        ))}
        {!highlights.length && <div style={{ ...line(1080, 42), margin: "auto" }}>{print(subtitle, "League player")}</div>}
      </div>
    </div>
  );
}

export async function drawCareerCard(view: CareerView) {
  const facts = careerCardFacts(view);
  const [logo, avatar, portrait] = await Promise.all([
    loadLeagueEmblem(), fetchOgImage(view.player.avatarUrl), facts.hero ? fetchOgImage(heroPortrait(facts.hero)) : null,
  ]);
  const png = await drawOgImage(<CareerCardArt view={view} facts={facts} logo={logo} avatar={avatar} portrait={portrait} />);
  // A malformed remote image should never cost the player their card.
  return png || (!avatar && !portrait) ? png : drawOgImage(<CareerCardArt view={view} facts={facts} logo={logo} avatar={null} />);
}
