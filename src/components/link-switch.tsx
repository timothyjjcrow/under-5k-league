import Link from "@/components/app-link";
import { cn } from "@/lib/utils";

/** Two or three short views of one page, each with an address of its own. */
export function LinkSwitch({ label, options, current }: {
  label: string;
  options: readonly { key: string; label: string; href: string }[];
  current: string;
}) {
  return (
    <nav aria-label={label} className="flex w-fit shrink-0 rounded-lg border border-line bg-surface-2/50 p-0.5">
      {options.map((option) => (
        <Link
          key={option.key}
          href={option.href}
          aria-current={option.key === current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:min-h-9",
            option.key === current ? "bg-accent/15 text-accent" : "text-muted hover:text-fg",
          )}
        >
          {option.label}
        </Link>
      ))}
    </nav>
  );
}
