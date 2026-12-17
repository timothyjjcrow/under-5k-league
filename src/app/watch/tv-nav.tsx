import Link from "@/components/app-link";
import { textLink } from "@/components/ui";

export const tvField = "block min-h-11 max-w-full rounded-lg border border-line bg-bg px-3 text-base sm:text-sm";

export function TvNav({ current }: { current: string }) {
  return <nav aria-label="League TV" className="flex flex-wrap gap-x-5 text-sm">
    {[["/watch", "Live TV"], ["/watch#tv-schedule", "Find a series"], ["/watch/studio", "My studio"],
      ["/watch/casters", "Casters"], ["/watch/archive", "Archive"], ["/highlights", "Highlights"]].map(([href, name]) =>
      <Link key={href} href={href} aria-current={current === href ? "page" : undefined}
        className={textLink("inline-flex min-h-11 items-center aria-[current=page]:text-fg")}>{name}</Link>)}
  </nav>;
}
