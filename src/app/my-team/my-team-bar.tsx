import Link from "@/components/app-link";
import { TeamCrest, buttonClasses, LinkArrow } from "@/components/ui";
import { MY_TEAM_HREF } from "@/lib/captains";
import { roomPath } from "@/lib/team-room";
import { cn } from "@/lib/utils";

const tab =
  "-mb-px inline-flex min-h-12 min-w-0 flex-1 items-center justify-center border-b-2 px-2 text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:flex-none sm:px-6";
/** The bar's phone fit: links sized by their labels, scrolling when they can't all fit. */
export const myTeamBarPhone =
  "max-sm:overflow-x-auto max-sm:overflow-y-hidden max-sm:[scrollbar-width:none] max-sm:[&>a]:min-w-max max-sm:[&>a]:flex-auto max-sm:[&>a]:px-1 max-sm:[&>a]:text-sm";
const idle = "border-transparent text-muted hover:border-line hover:text-fg";

export function MyTeamHeader({ team, seasonName, as: Name = "h1" }: {
  team: { id: string; name: string; logoUrl: string | null };
  seasonName: string;
  /** The Prep page has its own h1. */
  as?: "h1" | "p";
}) {
  return (
    <header className="flex min-w-0 items-center gap-3">
      <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={48} />
      <div className="min-w-0 flex-1">
        <Name className="font-display text-2xl font-bold leading-tight sm:text-3xl [overflow-wrap:anywhere]">{team.name}</Name>
        <p className="text-sm text-muted [overflow-wrap:anywhere]">My Team · {seasonName}</p>
      </div>
      <Link href={`/teams/${team.id}`} aria-label="View team page" className={buttonClasses("secondary", "sm", "min-h-11 max-sm:px-2")}>
        <span className="max-sm:hidden">View team page</span><span className="sm:hidden">Team page</span> <LinkArrow />
      </Link>
    </header>
  );
}

/** Prep is a page of its own (it saves as people type), so it sits in the
 * tab bar as a link. */
export function PrepLink({ teamId }: { teamId: string }) {
  return <Link href={roomPath(teamId)} className={`${tab} ${idle}`}>Prep</Link>;
}

/** The same bar on the Prep page, where every other tab is a link back. */
export function PrepBar({ captain }: { captain: boolean }) {
  const links = [
    ["Match", "matches"], ["Roster", "roster"], ["Scrims", "scrims"],
    ...(captain ? [["Manage", "team"]] : []),
  ];
  return (
    <nav aria-label="My Team" className={cn("flex w-full border-b border-line bg-bg", myTeamBarPhone, "max-sm:[&>span]:min-w-max max-sm:[&>span]:flex-auto max-sm:[&>span]:px-1 max-sm:[&>span]:text-sm")}>
      {links.map(([label, hash]) => (
        <Link key={hash} href={`${MY_TEAM_HREF}#${hash}`} className={`${tab} ${idle}`}>{label}</Link>
      ))}
      <span aria-current="page" className={`${tab} border-accent text-fg`}>Prep</span>
    </nav>
  );
}
