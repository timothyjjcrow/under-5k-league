import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { Badge, Card, textLink } from "@/components/ui";
import { loadPracticeData } from "@/lib/practice-data";
import { singleSearchParam } from "@/lib/search-params";
import { Practice } from "./practice";

export const metadata = { title: "Practice auction", description: "Try a mock draft with the league player pool and simulated captains." };

export default async function PracticePage({ searchParams }: { searchParams: Promise<{ season?: string | string[] }> }) {
  const season = singleSearchParam((await searchParams).season);
  if (season === null || (season && !/^[a-zA-Z0-9_-]{1,128}$/.test(season))) notFound();
  const data = await loadPracticeData(season);
  if (!data && season) notFound();
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Badge tone="accent">Simulation only</Badge>
          <h1 className="mt-2 font-display text-3xl font-semibold">Practice auction</h1>
          <p className="mt-1 text-sm text-muted">Try a draft against simulated captains. Practice bids never reach the live auction.</p>
        </div>
        <Link href="/teams" className={textLink("inline-flex min-h-11 items-center text-sm")}>League teams →</Link>
      </header>
      {data ? (
        <>
          {data.seasons.length > 1 && <nav aria-label="Practice seasons" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {data.seasons.map(s => <Link key={s.id} href={"/draft/practice?season=" + encodeURIComponent(s.id)}
              aria-current={data.selected.id === s.id ? "page" : undefined}
              className={textLink("inline-flex min-h-11 items-center aria-[current=page]:font-bold aria-[current=page]:text-fg")}>
              {s.name}
            </Link>)}
          </nav>}
          {data.teams.length + data.pool.length >= 3 ? <Practice key={data.selected.id} data={data} /> :
            <Card className="p-5">Practice opens when there are at least two captains and one player to bid on.</Card>}
        </>
      ) : <Card className="p-5">Practice opens once a season has a player pool.</Card>}
    </div>
  );
}
