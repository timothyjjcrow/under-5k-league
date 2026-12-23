import { CopyPostLink } from "@/components/copy-post-link";
import { LocalTime } from "@/components/local-time";
import { Button, LinkArrow, textLink } from "@/components/ui";
import type { TvGuide } from "@/lib/tv-guide";
import { multiviewPath, screenId, type TvStream } from "@/lib/tv-selection";
import type { SeriesContext } from "./series-context";

export function InvitationDetails({ streams, guide, fits }: {
  streams: TvStream[]; guide: TvGuide; fits: boolean;
}) {
  const ids = [...new Set(streams.map(s => s.match?.id))];
  return <div className="mt-2 space-y-2" data-tv-invitation>
    {ids.map(id => {
      const channels = streams.filter(s => s.match?.id === id);
      const { match } = channels[0];
      const fixture = guide.fixtures.find(f => f.id === id);
      return <div key={id ? "match/" + id : "players"}>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <strong>{match ? match.home + " vs " + match.away : "Dota 2 player streams"}</strong>
          {fixture && <span className="text-xs text-muted">Kickoff{" "}
            <LocalTime ts={Date.parse(fixture.scheduledAt)} variant="full" initial={fixture.scheduledLabel} />
          </span>}
        </p>
        <div className="flex flex-wrap gap-x-4">
          {channels.map(s => fits
            ? <span className="text-muted" key={s.login}>{s.name} · @{s.login}</span>
            : <a key={s.login} href={s.url} target="_blank" rel="noreferrer"
                className={textLink("inline-flex min-h-11 items-center gap-1")}>
                {s.name} · @{s.login} on Twitch <LinkArrow out />
              </a>)}
        </div>
      </div>;
    })}
  </div>;
}

type Preset = { id: string; label: string; pair: TvStream[] };

// Use only live feeds from this card. Two POV streams may be teammates
// or stand-ins. Prefer opposite rosters when both memberships are known.
export function seriesPresets(streams: TvStream[], roster?: SeriesContext) {
  const match = streams[0]?.match;
  const presets: Preset[] = [];
  if (!match) return presets;
  const same = streams.filter(s => s.match?.id === match.id);
  const cast = same.find(s => s.kind === "commentary");
  const players = same.filter(s => s.kind === "pov");
  if (cast && players.length) presets.push({ id: "cast-pov", label: "Cast + POV", pair: [cast, players[0]] });
  if (players.length > 1) {
    const home = players.find(s => roster?.home.some(member => member.id === s.userId));
    const away = players.find(s => roster?.away.some(member => member.id === s.userId));
    const opponents = home && away && home !== away;
    presets.push({
      id: "two-povs", label: opponents ? "Rival POVs" : "Two POVs",
      pair: opponents ? [home, away] : players.slice(0, 2),
    });
  }
  return presets;
}

export function PairedViews({ presets, watch, fits, playing }: {
  presets: Preset[]; watch: (pair: TvStream[]) => void; fits: boolean; playing: string[];
}) {
  if (!presets.length) return null;
  return (
    <div className="space-y-1">
      {presets.map(({ id, label, pair }) => {
        const path = multiviewPath(pair.map(s => ({ id: screenId(s) })));
        const names = pair.map(s => "@" + s.login).join(" + ");
        const active = playing.length === 2 && pair.every(s => playing.includes(screenId(s)));
        return <div key={path} data-tv-preset={id}
          className="flex flex-wrap items-center justify-center gap-x-3 rounded-lg bg-bg/60 px-2 text-xs">
          {fits && !active ? <Button variant="secondary" size="sm" className="min-h-11 sm:min-h-9" onClick={() => watch(pair)}>
            <span aria-hidden>▶</span> {label}
          </Button> : <strong>{label}</strong>}
          <span className="min-w-0 text-muted">{names}</span>
          <CopyPostLink path={path} title={label + " · " + names} label="Copy pair" />
        </div>;
      })}
    </div>
  );
}
