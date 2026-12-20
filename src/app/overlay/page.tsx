import Link from "@/components/app-link";
import { OverlaySource } from "@/components/overlay-source";
import { buttonClasses } from "@/components/ui";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { shareMetadata } from "@/lib/share-metadata";

export const metadata = {
  ...shareMetadata("Stream graphics", "League artwork and OBS Browser sources for your stream.", "/overlay"),
  robots: { index: false, follow: false },
};

export default function StreamGraphics() {
  return (
    <div className="mx-auto max-w-5xl text-sm text-muted">
      <header className="flex min-h-72 flex-col items-start justify-end rounded-xl border border-line bg-cover bg-center px-6 py-7 sm:px-9 sm:py-10"
        style={{ backgroundImage: 'linear-gradient(90deg, #07101afc, #07101ac4 35%, #07101a11 78%), url("/brand/league-valley.webp")' }}>
        <p className="font-display text-base tracking-widest text-accent uppercase">{LEAGUE_CONFIG.name}</p>
        <h1 className="mt-1 font-display text-4xl font-bold text-white sm:text-5xl">Stream graphics</h1>
        <p className="mt-4 mb-5 max-w-sm leading-relaxed text-fg">
          Casting a series? Pick a match on the schedule and open Stream overlays for OBS
          to get team logos, live series scores and player spotlights.
        </p>
        <Link href="/schedule" className={buttonClasses("accent")}>Find a match</Link>
      </header>
      <h2 className="mt-8 font-display text-2xl font-semibold text-fg">For any stream</h2>
      <p className="mt-1 leading-relaxed">
        Copy a link into an OBS Browser source at the size shown. These graphics work year-round, even between seasons.
      </p>
      <ul className="mt-3 grid gap-x-10 divide-y divide-line border-y border-line sm:grid-cols-2 sm:divide-none">
        <OverlaySource matchId="league" widget="starting" description="Open with the league crest and animated valley." />
        <OverlaySource matchId="league" widget="break" description="A five-minute countdown with rotating league facts." />
        <OverlaySource matchId="league" widget="ending" description="Thank viewers and point them to the league site." />
        <OverlaySource matchId="league" widget="seal" description="A small league crest with a soft glint, sized for a tight corner." />
        <OverlaySource matchId="league" widget="bug" description="A transparent corner logo that reveals the website address." />
      </ul>
      <p className="mt-5 leading-relaxed">
        In OBS, right-click a source and choose <strong className="text-fg">Interact</strong>. On a break,
        press R to restart or + and − to adjust by a minute. Click the watermark to toggle the website address.
      </p>
    </div>
  );
}
