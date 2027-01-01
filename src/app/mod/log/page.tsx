import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { ModFrame, ModGateScreen, loadModContext } from "@/components/mod-frame";
import { Card, CardBody, CardHeader, buttonClasses } from "@/components/ui";
import { ROLE } from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { singleSearchParam } from "@/lib/search-params";

export const metadata = { title: "Log · Moderator", robots: { index: false } };

const PAGE_SIZE = 50;

/** What the moderators have done. An admin's own changes never show here. */
export default async function ModLogPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const ctx = await loadModContext();
  if (ctx.gate !== "staff") return <ModGateScreen gate={ctx.gate} path="/mod/log" />;
  const before = singleSearchParam((await searchParams).before);
  const cursor = before
    ? await prisma.adminAction.findFirst({
        where: { id: before, actorRole: ROLE.MODERATOR },
        select: { id: true, createdAt: true },
      })
    : null;
  if (before && !cursor) notFound();
  const found = await prisma.adminAction.findMany({
    where: {
      actorRole: ROLE.MODERATOR,
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    select: { id: true, createdAt: true, actorName: true, summary: true },
  });
  const rows = found.slice(0, PAGE_SIZE);
  return (
    <ModFrame tab="log">
      <Card>
        <CardHeader
          headingLevel={2}
          title="Moderator log"
          subtitle="Every moderator and every admin can read this."
        />
        <CardBody className="space-y-3">
          {rows.length === 0 ? (
            <p className="text-sm text-muted">No moderator has changed anything yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li
                  key={r.id}
                  className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 text-sm [overflow-wrap:anywhere]"
                >
                  <span className="font-medium">{r.actorName}</span>
                  <span className="min-w-0 flex-1 basis-60 text-muted">{r.summary}</span>
                  <LocalTime
                    ts={r.createdAt.getTime()}
                    variant="short"
                    initial={formatLeagueMatchTime(r.createdAt, "short")}
                    className="text-xs text-muted tabular-nums"
                  />
                </li>
              ))}
            </ul>
          )}
          {found.length > PAGE_SIZE || cursor ? (
            <p className="flex flex-wrap gap-2">
              {cursor ? (
                <Link href="/mod/log" className={buttonClasses("secondary", "sm", "min-h-11")}>
                  Newest
                </Link>
              ) : null}
              {found.length > PAGE_SIZE ? (
                <Link
                  href={`/mod/log?before=${rows[rows.length - 1].id}`}
                  className={buttonClasses("secondary", "sm", "min-h-11")}
                >
                  Older
                </Link>
              ) : null}
            </p>
          ) : null}
        </CardBody>
      </Card>
    </ModFrame>
  );
}
