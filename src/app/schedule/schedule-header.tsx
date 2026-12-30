import { Carving } from "@/components/carving/carving";
import carving from "@/components/carving/carving.module.css";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SlotYours } from "./slot-yours";
import styles from "./schedule-header.module.css";

export function ScheduleHeader({
  title,
  season,
  progress,
  matchNight,
  matchNightTs,
  calendar,
}: {
  title: string;
  season?: string;
  progress?: string | null;
  matchNight?: string | null;
  /** A kickoff in that slot (usualSlotKickoff), for the reader's own clock. */
  matchNightTs?: number | null;
  calendar?: ReactNode;
}) {
  return (
    <header className={cn("landscape-band", styles.header)}>
      <Carving place="schedule" />
      <div className={cn(styles.copy, carving.shade)}>
        {season && <div className={styles.season}>{season}</div>}
        <h1 className="font-display font-bold tracking-tight">{title}</h1>
        {progress && <p className={styles.progress}>{progress}</p>}
        {calendar && matchNight && (
          <p className={styles.slot}>
            Usual slot · {matchNight}
            {matchNightTs != null ? <SlotYours ts={matchNightTs} /> : null}
          </p>
        )}
      </div>
      {calendar && (
        <div className={styles.footer}>
          {calendar}
        </div>
      )}
    </header>
  );
}
