import { heroById, heroPortrait } from "@/lib/heroes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { drawOgImage, fetchOgImage, loadLeagueEmblem } from "@/lib/og-assets";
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

/** Keep the date and scope of each fact on standalone downloads, too. */
function poster(story: WrappedStory, slide: WrappedSlide, logo: string | null, portrait: string | null) {
  const emblem = ogEmblem(logo, LEAGUE_CONFIG.region === "eu");
  const [ink, glow] = wrappedColors[slide.kind];
  const stat = plain(slide.stat, "—");
  const heading = plain(slide.headline, "Season Wrapped");
  const chapter = story.slides.findIndex(s => s.slug === slide.slug) + 1;
  const facts = slide.facts;
  return (
    <div style={{
      display: "flex", flexDirection: "column", width: 1200, height: 630, overflow: "hidden",
      position: "relative", fontFamily: "Oswald", color: "#ffffff", fontWeight: 600,
      backgroundImage: "linear-gradient(132deg, " + glow + ", #101527 57%, #0d1020)",
    }}>
      {[620, 490, 402, 378].map((size, i) => (
        <div key={size} style={{
          display: "flex", position: "absolute", top: (facts.length ? 294 : 353) - size / 2, left: 936 - size / 2,
          width: size, height: size, borderRadius: size / 2, border: (i === 2 ? 7 : 2) + "px solid " + ink,
          opacity: i === 2 ? 0.28 : 0.13,
        }} />
      ))}
      <div style={{ display: "flex", alignItems: "center", height: 104, margin: "0 52px", borderBottom: "2px solid #ffffff35" }}>
        {emblem && (
          // eslint-disable-next-line @next/next/no-img-element -- drawn by Satori from the regional emblem
          <img alt="" src={emblem.src} width={emblem.width} height={emblem.height}
            style={{ marginRight: 20, borderRadius: emblem.radius }} />
        )}
        <div style={{ ...textStyle(370, 30), color: ink }}>{plain(LEAGUE_CONFIG.name, "League") + " · WRAPPED"}</div>
        <div style={{ ...textStyle(436, 30), marginLeft: "auto" }}>{plain(story.season, "Season")}</div>
        <div style={{ marginLeft: 28, color: ink, fontSize: 26 }}>{chapter + " / " + story.slides.length}</div>
      </div>
      <div style={{ display: "flex", height: facts.length ? 382 : 489, alignItems: "center", paddingLeft: 53 }}>
        <div style={{ display: "flex", width: 690, flexDirection: "column" }}>
          <div style={{ ...textStyle(645, 30), color: ink }}>{plain(story.player, "Player")}</div>
          <div style={{ ...textStyle(650, heading.length > 32 ? 46 : 59, 2), marginTop: 8 }}>{heading}</div>
          <div style={{ ...textStyle(643, 27, 3), fontWeight: 400, color: "#e3eafb", marginTop: 16 }}>
            {plain(slide.body, "Season Wrapped")}
          </div>
          <div style={{ ...textStyle(650, 22), color: ink, letterSpacing: 1.3, marginTop: 24 }}>
            {plain(slide.eyebrow, "League").toUpperCase()}
          </div>
        </div>
        <div style={{ display: "flex", width: 386, height: 350, flexDirection: "column",
          justifyContent: portrait ? "flex-end" : "center", alignItems: "center", textAlign: "center",
          position: "relative", overflow: "hidden", border: portrait ? "3px solid " + ink : "none",
          borderRadius: "180px 180px 35px 35px" }}>
          {portrait && (
            <div style={{ display: "flex", position: "absolute", top: 0, width: 386, height: 350, backgroundColor: "#091023" }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- canonical hero image as a bounded data URI */}
              <img alt="" src={portrait} width={496} height={279} style={{ position: "absolute", left: -55, top: 0 }} />
              <div style={{ display: "flex", position: "absolute", width: 386, height: 350,
                backgroundImage: "linear-gradient(180deg, #09102300 23%, #091023c7 59%, #091023 83%)" }} />
            </div>
          )}
          <div style={{ ...textStyle(360, Math.min(portrait ? 85 : 116, Math.max(38, Math.floor(545 / stat.length)))), color: ink }}>
            {stat}
          </div>
          {slide.unit && <div style={{ ...textStyle(364, 29), marginBottom: portrait ? 24 : 0 }}>{plain(slide.unit, "")}</div>}
        </div>
      </div>
      {!!facts.length && (
        <div style={{ display: "flex", margin: "0 52px", alignItems: "center", height: 107, borderTop: "2px solid #ffffff35" }}>
          {facts.map(({ label, value }, i) => (
            <div key={i} style={{ display: "flex", width: 1096 / facts.length, flexDirection: "column",
              alignItems: "center", borderLeft: i ? "2px solid #ffffff35" : "none" }}>
              <div style={textStyle(339, 38)}>{plain(value, "—")}</div>
              <div style={{ ...textStyle(339, 22), fontWeight: 400, color: "#cdd7ee" }}>{plain(label, "")}</div>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", margin: "0 52px" }}>
        {story.slides.map((s, i) => (
          <div key={s.slug} style={{ display: "flex", flexGrow: 1, height: 7, marginRight: 7,
            backgroundColor: i < chapter ? ink : "#ffffff30" }} />
        ))}
      </div>
    </div>
  );
}

export async function drawWrappedPoster(story: WrappedStory, slide: WrappedSlide) {
  const hero = slide.heroId && heroById(slide.heroId);
  const [logo, portrait] = await Promise.all([
    loadLeagueEmblem(), hero ? fetchOgImage(heroPortrait(hero)) : null,
  ]);
  const png = await drawOgImage(poster(story, slide, logo, portrait));
  return png || !portrait ? png : drawOgImage(poster(story, slide, logo, null));
}
