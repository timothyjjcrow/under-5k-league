import { DateJump } from "./date-jump";
import Link from "@/components/app-link";
import { PageTabs } from "@/components/page-tabs";
import { buttonClasses, textLink } from "@/components/ui";
import { historyHref, ladderReturnHref, type HistoryFilters } from "./history-filters";

export function HistorySearch({
  filters,
  signedIn,
  playerName,
  duels = false,
  page,
  pages,
  results,
}: {
  filters: HistoryFilters;
  signedIn: boolean;
  playerName?: string;
  duels?: boolean;
  page: number;
  pages: number;
  results: { id: string; ts: number; won?: boolean | null }[];
}) {
  const path = duels ? "/inhouse/history/duels" : "/inhouse/history";
  const control = "h-11 min-w-0 rounded-lg border border-line bg-surface-2 px-3 text-base text-fg sm:text-sm";
  const decided = results.filter(game => game.won != null);
  const wins = decided.filter(game => game.won).length;
  return (
    <>
    {/* One history, two kinds of game: the search carries across. */}
    <PageTabs
      label="Inhouse history"
      active={duels ? "duels" : "games"}
      className="mb-4"
      tabs={[
        { key: "games", href: historyHref("/inhouse/history", filters), label: "5v5 games" },
        { key: "duels", href: historyHref("/inhouse/history/duels", filters), label: "1v1 duels" },
      ]}
    />
    <div id="history-search" data-page-jump="Search and filters" className="scroll-mt-24 space-y-2">
      {filters.player ? (
        <div className="flex flex-wrap items-center gap-x-4 rounded-lg border border-line bg-surface px-3 py-1 text-sm">
          <span className="min-w-0 flex-1 basis-36 text-fg [overflow-wrap:anywhere]">
            {playerName ? <>Games with <strong className="text-accent">{playerName}</strong></> : "Filtered by ladder player"}
          </span>
          <Link className={textLink("inline-flex min-h-11 items-center")}
            href={historyHref(path, { ...filters, player: undefined })}>Remove player</Link>
          <Link className={textLink("inline-flex min-h-11 items-center")}
            href={ladderReturnHref(filters, duels)}>Back to ladder</Link>
        </div>
      ) : null}
      {/* One solid panel: the page's carving runs behind this row. */}
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-2 lg:flex-row lg:items-center lg:gap-4">
        <form
          key={historyHref(path, filters)}
          action={path}
          role="search"
          aria-label={duels ? "Search duels" : "Search inhouse games"}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
        >
          {filters.player && <input type="hidden" name="player" value={filters.player} />}
          {filters.monthly && <input type="hidden" name="ladder" value="month" />}
          {filters.month && <input type="hidden" name="month" value={filters.month} />}
          <input
            type="search"
            name="q"
            maxLength={80}
            defaultValue={filters.q}
            placeholder="Player or match ID"
            aria-label="Player name or Dota match ID"
            className={`${control} flex-1 basis-40 placeholder:text-muted`}
          />
          <button className={buttonClasses("secondary", "sm", "min-h-11")}>Search</button>
          {signedIn ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 px-1 text-sm">
              <input type="checkbox" name="mine" value="1" defaultChecked={filters.mine} className="size-4 accent-accent" />
              My games only
            </label>
          ) : null}
          {filters.q || filters.mine ? (
            <Link href={historyHref(path, { ...filters, q: "", mine: false })} className={textLink("inline-flex min-h-11 items-center px-1 text-sm")}>
              Clear filters
            </Link>
          ) : null}
        </form>
        {pages > 1 ? (
          <form action={path} className="flex items-center justify-end gap-2 text-sm">
            {filters.player && <input type="hidden" name="player" value={filters.player} />}
            {filters.monthly && <input type="hidden" name="ladder" value="month" />}
          {filters.month && <input type="hidden" name="month" value={filters.month} />}
            {filters.q ? <input type="hidden" name="q" value={filters.q} /> : null}
            {filters.mine ? <input type="hidden" name="mine" value="1" /> : null}
            <label className="flex items-center gap-2 text-muted">
              Page
              <input
                key={page}
                type="number"
                name="page"
                min={1}
                max={pages}
                defaultValue={page}
                className={`${control} w-20`}
              />
              of {pages}
            </label>
            <button className={buttonClasses("secondary", "sm", "min-h-11")}>Go</button>
          </form>
        ) : null}
      </div>
      {decided.length ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-3 py-2.5">
          <div className="min-w-0 flex-1 basis-32">
            <p className="text-xs font-medium text-muted [overflow-wrap:anywhere]">
              {filters.player ? playerName ?? "Ladder player" : "Your results"} · This page
            </p>
            <p className="font-mono text-lg font-semibold tabular-nums">
              <span className="text-success">{wins}W</span>{" "}
              <span className="text-danger-soft">{decided.length - wins}L</span>
              <span className="ml-3 text-sm text-muted">{Math.round(wins / decided.length * 100)}% wins</span>
            </p>
          </div>
          <nav aria-label="Recent results on this page" className="order-last flex flex-wrap gap-1 sm:order-none">
            {decided.slice(0, 6).map(({ id, won }, i) => (
              <a key={id} href={`#${id}`}
                aria-label={`Jump to ${won ? "win" : "loss"}, ${i === 0 ? "most recent game" : `${i + 1} games back`} on this page`}
                className={`grid size-9 place-items-center rounded-lg border font-mono text-sm font-semibold hover:border-current ${won ? "border-success/25 bg-success/10 text-success" : "border-danger/25 bg-danger/10 text-danger-soft"}`}>
                {won ? "W" : "L"}
              </a>
            ))}
          </nav>
          {signedIn && !filters.mine && !filters.player && (
            <Link href={historyHref(path, { q: "", mine: true })} className={textLink("inline-flex min-h-10 items-center text-sm")}>
              All my games →
            </Link>
          )}
        </div>
      ) : null}
    </div>
    {results.length > 10 ? (
      <nav aria-label="Browse results" className="sticky top-16 z-10 my-2! flex items-center gap-2 rounded-xl border border-line bg-bg/95 px-2 py-1 text-sm shadow-md backdrop-blur sm:gap-4 sm:px-3">
        <a href="#history-search" className={textLink("inline-flex min-h-11 shrink-0 items-center")}>↑ Filters</a>
        <DateJump results={results} />
        <Link href={ladderReturnHref(filters, duels)} className={textLink("ml-auto inline-flex min-h-11 shrink-0 items-center max-sm:hidden")}>Ladder →</Link>
      </nav>
    ) : null}
    </>
  );
}
