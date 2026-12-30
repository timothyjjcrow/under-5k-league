import type { CSSProperties } from "react";
import { preload } from "react-dom";
import Link from "@/components/app-link";
import { HeroIcon } from "@/components/hero-icon";
import { heroById, heroPortrait } from "@/lib/heroes";
import { wrappedColors, type WrappedSlide, type WrappedStory } from "@/lib/wrapped";
import styles from "./wrapped-slide.module.css";

// The league's carved landscapes, and the inhouse room's own lake. The focal
// point of each stays in view as the frame narrows. Only the visible chapter
// requests a picture, always from this deployment.
const scenes = {
  intro: ["carved/valley", "74%"],
  record: ["carved/coast", "72%"],
  heroes: ["carved/volcano", "68%"],
  moment: ["carved/falls", "73%"],
  impact: ["carved/glacier", "70%"],
  pubs: ["carved/dunes", "62%"],
  inhouse: ["carved/stones", "76%"],
  partners: ["carved/great-tree", "46%"],
  rivals: ["carved/two-lands", "50%"],
  honors: ["carved/cavern", "70%"],
  final: ["carved/northern-lights", "66%"],
} as const;

// Draw a proportion only when the displayed mark explicitly gives both
// sides of the record. A duration, streak or stat line gets plain ornament.
function winShare(stat: string) {
  const record = /^(\d+)W (\d+)L$/.exec(stat);
  if (!record) return null;
  const wins = Number(record[1]);
  const total = wins + Number(record[2]);
  return Number.isSafeInteger(total) && total > 0 ? wins * 100 / total : null;
}

function Dial({ share }: { share: number | null }) {
  return (
    <svg className={styles.dial} aria-hidden="true" focusable="false" viewBox="0 0 200 200"
      fill="none" stroke="currentColor">
      <g className={styles.orbit}>
        <circle cx="100" cy="100" r="95" strokeOpacity=".36" strokeWidth=".55" />
        <circle cx="100" cy="100" r="90" pathLength="120" strokeDasharray=".13 1.87"
          strokeWidth="2.4" strokeOpacity=".68" />
        <circle cx="100" cy="100" r="90" pathLength="120" strokeDasharray=".26 9.74"
          strokeWidth="5" />
        <circle cx="100" cy="100" r="98" pathLength="120" strokeDasharray="9 21"
          strokeDashoffset="-10.5" strokeWidth="1.4" />
      </g>
      <circle cx="100" cy="100" r="84" fill="#071020" fillOpacity=".58"
        strokeWidth={share === null ? 0.8 : 3.5} strokeOpacity=".3" />
      {share !== null && (
        <circle className={styles.portion} cx="100" cy="100" r="84" pathLength="100"
          strokeWidth="3.5" strokeDasharray="100 100" strokeDashoffset={100 - share}
          transform="rotate(-90 100 100)" />
      )}
      <g fill="currentColor" stroke="none">
        <path d="M100 0 103 5 100 12 97 5Z M100 188 103 195 100 200 97 195Z" />
        <path d="M0 100 5 97 12 100 5 103Z M188 100 195 97 200 100 195 103Z" />
        <path className={styles.star} d="M100 23Q101 33 110 34Q101 35 100 45Q99 35 90 34Q99 33 100 23Z" />
        <path d="M100 158 103 162 100 166 97 162Z M68 162 92 161 92 163Z M132 162 108 161 108 163Z" />
      </g>
    </svg>
  );
}

function GameStrip({ results }: { results: NonNullable<WrappedSlide["results"]> }) {
  return (
    <div className={styles.results}>
      <span>{results.length === 1 ? "Open game" : "Latest games · oldest first"}</span>
      <div>
        {results.map(({ href, won, kda, heroId }) => {
          const hero = heroById(heroId);
          const label = [won ? "Win" : "Loss", hero?.name, kda, "Open box score"].filter(Boolean).join(" · ");
          return (
            <Link key={href} href={href} aria-label={label} title={label} data-win={won}>
              {hero && <HeroIcon hero={hero} size={24} />}
              <b>{won ? "W" : "L"}</b>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function WrappedSlideArt({ slide, story }: { slide: WrappedSlide; story: WrappedStory }) {
  const [ink, glow] = wrappedColors[slide.kind];
  const [image, focus] = scenes[slide.kind];
  const painting = "/brand/" + image + "-small.webp";
  // Let a shared link request its own painting before the stylesheet loads.
  preload(painting, { as: "image", fetchPriority: "high" });
  const hero = slide.heroId && heroById(slide.heroId);
  const theme = {
    "--ink": ink,
    "--glow": glow,
    "--painting": 'url("' + painting + '")',
    "--focus": focus,
    "--portrait": hero ? 'url("' + heroPortrait(hero) + '")' : undefined,
    "--digits": Math.max(1, Array.from(slide.stat).length),
  } as CSSProperties;
  return (
    <div className={styles.frame} style={theme} data-wrapped-art={slide.slug}>
      <div className={styles.panel}>
        <p className={styles.eyebrow}>
          <svg aria-hidden="true" focusable="false" viewBox="0 0 36 18" fill="currentColor">
            <path d="M0 9 16 7 16 11Z M14 9 23 0 32 9 23 18ZM18 9 23 14 28 9 23 4Z" fillRule="evenodd" />
            {story.finished && <path d="M21 9 23 6 25 9 23 12Z" />}
          </svg>
          {slide.eyebrow}
        </p>
        <h2 className={styles.title} dir="auto">{slide.headline}</h2>
        <div className={styles.medallion} data-portrait={hero ? hero.name : undefined}>
          {hero ? <div className={styles.portrait} aria-hidden="true" /> : <Dial share={winShare(slide.stat)} />}
          <div className={styles.mark}>
            <strong data-wrapped-stat="">{slide.stat}</strong>
            {slide.unit && <span>{slide.unit}</span>}
          </div>
        </div>
        <div className={styles.body}>
          <p dir="auto">{slide.body}</p>
          {slide.results?.length ? <GameStrip results={slide.results} /> : null}
        </div>
        {slide.facts.length > 0 && (
          <dl className={styles.facts} data-wrapped-facts="">
            {slide.facts.map(({ label, value }, index) => (
              <div key={index}>
                <dt>{label}</dt>
                <dd dir="auto">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}
