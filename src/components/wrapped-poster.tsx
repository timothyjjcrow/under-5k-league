import { LEAGUE_CONFIG } from "@/lib/league-config";
import { drawOgImage, loadLeagueEmblem } from "@/lib/og-assets";
import { playerImageText as plain } from "@/lib/player-image-text";
import { wrappedColors, type WrappedSlide, type WrappedStory } from "@/lib/wrapped";
import { ogEmblem } from "./og-card";

function textStyle(width: number, size: number, lines = 1) {
  return {
    display: "block", fontSize: size, maxWidth: width, maxHeight: size * lines * 1.23,
    wordBreak: "break-word", lineClamp: lines, textOverflow: "ellipsis", overflow: "hidden",
    lineHeight: 1.22,
  } as const;
}

/** One static chapter per Discord preview. Only the league mark and local
 * fonts are loaded. The text comes from the same public story as the page. */
export async function drawWrappedPoster(story: WrappedStory, slide: WrappedSlide) {
  const emblem = ogEmblem(await loadLeagueEmblem(), LEAGUE_CONFIG.region === "eu");
  const [ink, glow] = wrappedColors[slide.kind];
  const stat = plain(slide.stat, "—");
  const heading = plain(slide.headline, "Season Wrapped");
  const chapter = story.slides.findIndex(s => s.slug === slide.slug) + 1;
  return drawOgImage(
    <div style={{
      display: "flex", flexDirection: "column", width: 1200, height: 630, overflow: "hidden",
      position: "relative", fontFamily: "Oswald", color: "#ffffff", fontWeight: 600,
      backgroundImage: "linear-gradient(132deg, " + glow + ", #101527 60%, #0d1020)",
    }}>
      {[620, 488, 368, 334].map((size, i) => (
        <div key={size} style={{
          display: "flex", position: "absolute", top: 315 - size / 2, left: 933 - size / 2,
          width: size, height: size, borderRadius: size / 2, border: (i === 2 ? 7 : 2) + "px solid " + ink,
          opacity: i === 2 ? 0.36 : 0.16,
        }} />
      ))}
      <div style={{ display: "flex", alignItems: "center", height: 122, margin: "0 52px", borderBottom: "2px solid #ffffff35" }}>
        {emblem && (
          // eslint-disable-next-line @next/next/no-img-element -- rendered by next/og from the bundled league emblem
          <img alt="" src={emblem.src} width={emblem.width} height={emblem.height}
            style={{ marginRight: 20, borderRadius: emblem.radius }} />
        )}
        <div style={{ ...textStyle(530, 33), color: ink }}>{plain(LEAGUE_CONFIG.name, "League") + " · WRAPPED"}</div>
        <div style={{ ...textStyle(470, 32), marginLeft: "auto" }}>{plain(story.season, "Season")}</div>
      </div>
      <div style={{ display: "flex", height: 374, alignItems: "center", paddingLeft: 53 }}>
        <div style={{ display: "flex", width: 629, flexDirection: "column" }}>
          <div style={{ ...textStyle(620, 31), color: ink, marginBottom: 12 }}>{plain(story.player, "Player")}</div>
          <div style={textStyle(603, heading.length > 35 ? 53 : 64, 3)}>{heading}</div>
        </div>
        <div style={{ display: "flex", width: 500, flexDirection: "column", alignItems: "center", textAlign: "center" }}>
          <div style={{ ...textStyle(440, Math.min(136, Math.max(48, Math.round(620 / stat.length))), 2), color: ink }}>{stat}</div>
          {slide.unit && <div style={textStyle(335, 30, 2)}>{plain(slide.unit, "")}</div>}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", height: 100, margin: "0 52px", borderTop: "2px solid #ffffff35" }}>
        <div style={{ ...textStyle(952, 27, 2), fontWeight: 400 }}>{plain(slide.body, plain(slide.eyebrow, "Season Wrapped"))}</div>
        <div style={{ marginLeft: "auto", color: ink, fontSize: 32 }}>{chapter + " / " + story.slides.length}</div>
      </div>
      <div style={{ display: "flex", margin: "0 52px" }}>
        {story.slides.map((s, i) => (
          <div key={s.slug} style={{ display: "flex", flexGrow: 1, height: 7, marginRight: 7,
            backgroundColor: i < chapter ? ink : "#ffffff30" }} />
        ))}
      </div>
    </div>
  );
}
