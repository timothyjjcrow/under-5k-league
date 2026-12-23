import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { LinkArrow, textLink } from "@/components/ui";
import { championFinalLine } from "@/lib/champion-moment";
import type { ChampionPresentation } from "@/lib/champion-presentation";

type Final = NonNullable<Parameters<typeof championFinalLine>[0]> & { id: string };

// A legacy champion can be legitimate even when no final was recorded.
// Only link the actual series that verified the championship.
export function GrandFinalLink({
  presentation,
  matches,
  teamName,
}: {
  presentation: ChampionPresentation;
  matches: readonly Final[];
  teamName: ReadonlyMap<string, string>;
}) {
  const { championTeamId, authoritativeFinalId } = presentation;
  if (!championTeamId || !authoritativeFinalId) return null;
  const match = matches.find((m) => m.id === authoritativeFinalId);
  const line = championFinalLine(match, championTeamId);
  if (!line) return null;
  const opponent = teamName.get(line.opponentTeamId);

  return (
    <Link
      href={`/matches/${authoritativeFinalId}`}
      className={textLink("my-0 inline-flex min-h-9 max-w-full items-center gap-1 text-sm [overflow-wrap:anywhere]")}
    >
      <SiteResult fallback="Grand final →">
        <span>
          Grand final <strong className="tabular-nums">{line.score}</strong>
          {opponent ? ` vs ${opponent}` : ""}
          {line.forfeit ? " (forfeit)" : ""} <LinkArrow />
        </span>
      </SiteResult>
    </Link>
  );
}
