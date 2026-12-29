import Link from "@/components/app-link";
import {
  Card,
  CardHeader,
  LinkArrow,
  PlayerLink,
  textLink,
} from "@/components/ui";
import { recordWatchText, type RecordWatchLine } from "@/lib/records";

/**
 * Record watch: tonight's players whose career best sits within reach of a
 * league record (`recordWatchLines`: closest first, at most three). Props
 * only: the page reads the record book in its body and the preview picks the
 * lines for the players on each side's match-night roster, so this card adds
 * no query. Stored marks only, never a pace or an average; nothing renders
 * without a line.
 */
export function RecordWatch({
  lines,
  names,
}: {
  lines: readonly RecordWatchLine[];
  /** Display names by user id, for the players on either side tonight. */
  names: ReadonlyMap<string, string>;
}) {
  if (lines.length === 0) return null;
  // Players level on the same mark share a row: the sentence is the same.
  const rows = new Map<string, { line: RecordWatchLine; ids: string[] }>();
  for (const line of lines) {
    const key = `${line.key}:${line.best}`;
    const row = rows.get(key);
    if (row) row.ids.push(line.userId);
    else rows.set(key, { line, ids: [line.userId] });
  }
  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Record watch"
        headingLevel={2}
        subtitle="Career bests within reach of a league record"
        action={
          <Link href="/records" className={textLink("text-sm")}>
            Record book <LinkArrow />
          </Link>
        }
      />
      <ul className="divide-y divide-line-soft">
        {[...rows].map(([key, { line, ids }]) => (
          <li key={key} className="min-w-0 px-4 py-2.5 text-sm">
            <p className="flex min-w-0 flex-wrap gap-x-3 gap-y-2">
              {ids.map((id) => (
                <PlayerLink
                  key={id}
                  userId={id}
                  className="max-w-full font-medium [overflow-wrap:anywhere]"
                >
                  {names.get(id) ?? "League player"}
                </PlayerLink>
              ))}
            </p>
            <p className="text-muted [overflow-wrap:anywhere]">
              <span aria-hidden>{line.emoji} </span>
              {line.title} · {recordWatchText(line)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
