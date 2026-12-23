import { notFound, redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Badge, buttonClasses } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { signInHref } from "@/lib/sign-in";
import { roomId, roomPath, roomScope, roomSections } from "@/lib/team-room";
import { roomShell } from "@/lib/team-room-service";
import { singleSearchParam } from "@/lib/search-params";
import { TeamWorkspace } from "./workspace";

export const metadata = {
  title: "Private team room",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function TeamRoomPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ plan?: string | string[]; tab?: string | string[] }>;
}) {
  const [{ id }, query, viewer] = await Promise.all([params, searchParams, getSessionUser()]);
  const plan = singleSearchParam(query.plan);
  const tab = singleSearchParam(query.tab);
  const initial = roomSections.find(s => s === tab);
  if (!roomId.test(id) || plan === null || (plan && !roomScope.test(plan)) ||
    tab === null || (tab && !initial)) notFound();
  if (!viewer) redirect(signInHref(roomPath(id, plan, initial)));
  const shell = await roomShell(id, viewer.id);
  if (!shell || (plan && !shell.plans.some(c => c.key === plan))) notFound();
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl font-semibold">Team room</h1>
            <Badge tone="accent">Private</Badge>
          </div>
          <p className="mt-1 text-sm text-muted">{shell.team.name} · Roster and coaches can read and edit until season end.</p>
          {shell.people.some(person => person.captain && person.id === viewer.id) && (
            <Link href="/scrims#coaches" className="inline-flex min-h-11 items-center text-sm text-accent hover:underline">
              Review coach access →
            </Link>
          )}
        </div>
        <Link href={"/teams/" + id} className={buttonClasses("secondary", "sm")}>← Team page</Link>
      </header>
      <TeamWorkspace key={JSON.stringify([id, viewer.id, plan, tab])} teamId={id} viewerId={viewer.id} plans={shell.plans}
        people={shell.people} scope={plan ?? "general"} initial={initial ?? (plan ? "notes" : "pool")} />
    </div>
  );
}
