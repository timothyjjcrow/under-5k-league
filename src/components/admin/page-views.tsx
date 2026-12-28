import { Card, CardBody, CardHeader } from "@/components/ui";
import { readPageCounts } from "@/lib/page-count-service";
import type { PageTotal } from "@/lib/page-counts";

const DAYS = 7;
const TOP = 10;
const number = new Intl.NumberFormat("en-US");

/** Which pages get opened, and how much on a phone. Totals, never who. */
export async function PageViews() {
  const pages = await readPageCounts(DAYS);
  return (
    <Card id="adm-page-views" className="scroll-mt-40 overflow-hidden lg:scroll-mt-56">
      <CardHeader
        headingLevel={2}
        title="Page views"
        subtitle={`Last ${DAYS} days, about ten minutes behind. No names, no IP addresses.`}
      />
      {pages.length === 0 ? (
        <CardBody>
          <p className="text-sm text-muted">Nothing counted yet. The first numbers show within ten minutes of a page being opened.</p>
        </CardBody>
      ) : (
        <>
          <Table pages={pages.slice(0, TOP)} caption="Most opened pages" />
          {pages.length > TOP ? (
            <details className="group border-t border-line-soft">
              <summary className="flex min-h-11 cursor-pointer list-none items-center px-4 text-sm font-medium text-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">Show {pages.length - TOP} more</span>
                <span className="hidden group-open:inline">Show fewer</span>
              </summary>
              <Table pages={pages.slice(TOP)} caption="Other pages" />
            </details>
          ) : null}
        </>
      )}
    </Card>
  );
}

function Table({ pages, caption }: { pages: PageTotal[]; caption: string }) {
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">{caption}</caption>
      <colgroup><col /><col className="w-20" /><col className="w-28" /></colgroup>
      <thead>
        <tr className="border-b border-line-soft text-left text-xs text-muted">
          <th scope="col" className="px-4 py-2 font-medium">Page</th>
          <th scope="col" className="px-2 py-2 text-right font-medium">Views</th>
          <th scope="col" className="px-4 py-2 text-right font-medium">On a phone</th>
        </tr>
      </thead>
      <tbody>
        {pages.map(({ page, name, views, phoneShare }) => (
          <tr key={page} className="border-b border-line-soft last:border-0">
            <th scope="row" className="truncate px-4 py-2 text-left font-normal" title={page}>{name}</th>
            <td className="px-2 py-2 text-right tabular-nums">{number.format(views)}</td>
            <td className="px-4 py-2 text-right tabular-nums text-muted">{phoneShare}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
