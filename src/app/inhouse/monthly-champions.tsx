import Link from "@/components/app-link";
import { Avatar, Card, CardHeader, PlayerLink, textLink } from "@/components/ui";
import { loadPastInhouseMonths, type InhouseMonthLadder } from "@/lib/inhouse-ladder";
import { MONTH_MIN_GAMES } from "@/lib/inhouse-stats";

export const pastMonthHref = (month: Pick<InhouseMonthLadder, "key">) =>
  `/inhouse?ladder=month&month=${month.key}#inhouse-ladder`;

/** Shown at once; the rest open below, so the card never grows for ever. */
const SHOWN = 6;

function Months({ months }: { months: InhouseMonthLadder[] }) {
  return (
    <ul className="grid gap-x-6 px-4 py-2 [grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr))] sm:px-5">
      {months.map((month) => {
        const champion = month.ranked[0];
        return (
          <li key={month.key} className="flex min-w-0 items-center gap-3 py-2">
            {champion && (
              <span className="shrink-0"><Avatar name={champion.name} src={champion.avatar} size={36} /></span>
            )}
            <span className="min-w-0 flex-1">
              {champion ? (
                <PlayerLink userId={champion.userId} className="block truncate font-medium">{champion.name}</PlayerLink>
              ) : (
                <span className="block text-sm text-muted">Nobody played {MONTH_MIN_GAMES} games</span>
              )}
              <span className="block text-xs tabular-nums text-muted">
                {month.label}{champion ? ` · ${champion.wins}W ${champion.losses}L` : ""}
              </span>
            </span>
            <Link href={pastMonthHref(month)} className={textLink("inline-flex min-h-11 shrink-0 items-center text-sm")}>
              Standings<span className="sr-only"> for {month.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Who won each finished month, newest first. Nothing before the first one. */
export async function MonthlyChampions() {
  const months = await loadPastInhouseMonths();
  if (!months.length) return null;
  const older = months.slice(SHOWN);
  return (
    <Card className="overflow-clip">
      <CardHeader
        headingLevel={2}
        title="Monthly champions"
        subtitle={`Most inhouse wins in the month, from ${MONTH_MIN_GAMES} games`}
      />
      <Months months={months.slice(0, SHOWN)} />
      {older.length > 0 && (
        <details className="border-t border-line-soft">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm text-info sm:px-5">Earlier months</summary>
          <Months months={older} />
        </details>
      )}
    </Card>
  );
}
