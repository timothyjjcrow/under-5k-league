import { SiteResult } from "@/components/tv-spoilers";

/** "LIVE" with the series score spoken: the e2e and screen readers read it. */
export function LiveChip({ home, away }: { home: number; away: number }) {
  return (
    <SiteResult fallback={<span role="img" aria-label="Live" className="text-xs font-semibold text-danger-soft">LIVE</span>}>
      <span
        role="img"
        aria-label={`Live — series at ${home}–${away}`}
        className="inline-flex items-center gap-1.5 rounded-md bg-danger/10 px-1.5 py-0.5 font-mono text-xs tabular-nums text-danger-soft"
      >
        <span aria-hidden className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
        </span>
        <span aria-hidden>LIVE</span>
      </span>
    </SiteResult>
  );
}
